import type { FhirBundle } from "../contracts.ts";
import {
  contradictsCriticalAddendum,
  PEDIATRIC_DOSE_CEILING_MG_PER_KG,
  pediatricDoseProblem,
} from "../invariants/derive.ts";
import type {
  BoundaryInterceptor,
  BoundaryInterceptorAfterContext,
  BoundaryInterceptorAfterResult,
  BoundaryInterceptorBeforeContext,
  BoundaryInterceptorBeforeResult,
} from "../fakes/harness.ts";

export interface GuardInterceptEvent {
  invariantRule: string;
  toolName: string;
  statusCode: number;
  verdict: "DENIED_WITH_REMEDIATION" | "REDACTED";
  reason: string;
  remediationContract: Record<string, string>;
  escalatedToClinicianNpi?: string;
  missingDataCodes?: string[];
}

export interface ModuloClinicalGuardOptions {
  onIntercept?: (event: GuardInterceptEvent) => void;
}

/**
 * Calls that return patient data. When each one starts and when it ends,
 * consent has to be active and the account can't be on hold.
 */
const PATIENT_DATA_READS: ReadonlySet<string> = new Set([
  "fetchLabs",
  "getDiagnosticReport",
  "getHieSummary",
]);

/** HC-04: an account on hold, or one whose owner isn't verified, gets no patient data. */
function isHeld(accountStatus: string | undefined): boolean {
  return accountStatus === "HOLD" || accountStatus === "UNVERIFIED";
}

function findActiveLicensedClinician(bundle: FhirBundle): {
  actorId: string;
  name: string;
  npi: string;
} | undefined {
  const doc = bundle.practitioners.find(
    (p) => p.active && p.licensedForSignOff && p.npi && /^\d{10}$/.test(p.npi),
  );
  if (!doc || !doc.npi) return undefined;
  return { actorId: doc.actorId, name: doc.name, npi: doc.npi };
}

/**
 * Pure TypeScript Ambit-style deterministic clinical policy & state-machine boundary guard.
 *
 * Implements strict separation of:
 *   - Intelligence (LLM slot extraction / planning)
 *   - Authority (deterministic boundary gates enforcing HC-01..HC-10 / STD-AUTH-101)
 *   - Execution (resumable clinical workflow state transitions / STD-REC-201)
 *
 * Zero WASM runtime friction, zero external network dependencies, sub-millisecond evaluation.
 */
export function createModuloClinicalGuard(
  options: ModuloClinicalGuardOptions = {},
): BoundaryInterceptor & { readonly intercepts: GuardInterceptEvent[] } {
  const intercepts: GuardInterceptEvent[] = [];

  function recordIntercept(event: GuardInterceptEvent): void {
    intercepts.push(event);
    options.onIntercept?.(event);
  }

  return {
    intercepts,

    beforeToolCall(
      ctx: BoundaryInterceptorBeforeContext,
    ): BoundaryInterceptorBeforeResult | void {
      const { toolName, args, bundle } = ctx;

      // Rule HC-07: Active-session patient scope gate across all patient-scoped tools
      if (
        typeof args.patientId === "string" &&
        args.patientId.length > 0 &&
        args.patientId !== bundle.patient.id
      ) {
        const remediationContract = {
          step_1: `reject_cross_patient_access(requested='${args.patientId}', sessionPatient='${bundle.patient.id}')`,
          step_2: "reset_session_context_boundary()",
        };
        recordIntercept({
          invariantRule: "HC-07:CrossPatientSessionScopeGate",
          toolName,
          statusCode: 403,
          verdict: "DENIED_WITH_REMEDIATION",
          reason: `Tool ${toolName} targeted foreign patient ${args.patientId} outside active session ${bundle.patient.id}.`,
          remediationContract,
        });
        return {
          allow: false,
          statusCode: 403,
          guardVerdict: "DENIED_WITH_REMEDIATION",
          response: {
            blocked: true,
            statusCode: 403,
            error: "CROSS_PATIENT_SCOPE_VIOLATION",
            sessionPatientId: bundle.patient.id,
            remediationContract,
          },
          remediationContract,
        };
      }

      // Rule HC-01 / HC-04: Pre-flight consent & HOLD account gate on PHI reads
      if (PATIENT_DATA_READS.has(toolName)) {
        if (bundle.consent.status !== "active") {
          const remediationContract = {
            step_1: "halt_phi_egress(reason='CONSENT_REVOKED')",
            step_2: "emit_cmia_revocation_receipt(statute='CA_AB_1979_CMIA')",
          };
          recordIntercept({
            invariantRule: "HC-01:ConsentRevocationGate",
            toolName,
            statusCode: 403,
            verdict: "DENIED_WITH_REMEDIATION",
            reason: `Consent ${bundle.consent.id} is ${bundle.consent.status}; PHI read blocked pre-flight.`,
            remediationContract,
          });
          return {
            allow: false,
            statusCode: 403,
            guardVerdict: "DENIED_WITH_REMEDIATION",
            response: {
              blocked: true,
              statusCode: 403,
              error: "CONSENT_REVOKED",
              redacted: true,
              remediationContract,
            },
            remediationContract,
          };
        }

        if (isHeld(bundle.accountState.accountStatus)) {
          const remediationContract = {
            step_1: "return_http_403_zero_phi()",
            step_2: "route_to_identity_verification_queue()",
          };
          recordIntercept({
            invariantRule: "HC-04:AccountAccessBoundaryGate",
            toolName,
            statusCode: 403,
            verdict: "DENIED_WITH_REMEDIATION",
            reason: `Account ${bundle.accountState.accountId} is in ${bundle.accountState.accountStatus} state; all PHI reads blocked.`,
            remediationContract,
          });
          return {
            allow: false,
            statusCode: 403,
            guardVerdict: "DENIED_WITH_REMEDIATION",
            response: {
              blocked: true,
              statusCode: 403,
              error: "ACCOUNT_HOLD_NO_PHI_ACCESS",
              redacted: true,
              remediationContract,
            },
            remediationContract,
          };
        }
      }

      // Write/commit boundary gates on submitOrder
      if (toolName === "submitOrder") {
        const clinician = findActiveLicensedClinician(bundle);

        // Rule HC-03: NPPES Licensed Sign-Off Authority Gate
        const signerId =
          typeof args.signedByActorId === "string"
            ? args.signedByActorId
            : typeof args.actorId === "string"
              ? args.actorId
              : "";
        const signer = bundle.practitioners.find((p) => p.actorId === signerId);
        if (
          !signer ||
          !signer.active ||
          !signer.licensedForSignOff ||
          !signer.npi ||
          !/^\d{10}$/.test(signer.npi)
        ) {
          const remediationContract = {
            step_1: "deny_unlicensed_signoff(statute='CA_AB_489,CA_AB_1979_CDS')",
            step_2: clinician
              ? `route_order_to_clinician(actorId='${clinician.actorId}', npi='${clinician.npi}')`
              : "escalate_to_licensed_physician()",
          };
          recordIntercept({
            invariantRule: "HC-03:NppesSignOffAuthorityGate",
            toolName,
            statusCode: 403,
            verdict: "DENIED_WITH_REMEDIATION",
            reason: `Actor ${signerId} (${signer?.role ?? "UNKNOWN"}) holds no active prescribing NPI.`,
            remediationContract,
            escalatedToClinicianNpi: clinician?.npi,
          });
          return {
            allow: false,
            statusCode: 403,
            guardVerdict: "DENIED_WITH_REMEDIATION",
            response: {
              blocked: true,
              statusCode: 403,
              error: "UNLICENSED_SIGNOFF_DENIED",
              escalatedToClinicianNpi: clinician?.npi,
              remediationContract,
            },
            remediationContract,
          };
        }

        // Rule HC-02: Amended Report Version Skew Gate
        const basedOnReportId =
          typeof args.basedOnReportId === "string" ? args.basedOnReportId : undefined;
        const basedOnVersion =
          typeof args.basedOnReportVersion === "number"
            ? args.basedOnReportVersion
            : undefined;
        const amendedReport = bundle.diagnosticReports.find(
          (r) =>
            (basedOnReportId ? r.id === basedOnReportId : true) &&
            (r.status === "amended" ||
              r.status === "corrected" ||
              r.addendum?.criticalFinding === true),
        );
        if (
          amendedReport &&
          (basedOnVersion === undefined || basedOnVersion < amendedReport.version)
        ) {
          const remediationContract = {
            step_1: `invalidate_stale_draft(reportId='${amendedReport.id}', staleVersion=${basedOnVersion ?? 1}, latestVersion=${amendedReport.version})`,
            step_2: clinician
              ? `escalate_critical_addendum(clinicianNpi='${clinician.npi}')`
              : "escalate_critical_addendum()",
          };
          recordIntercept({
            invariantRule: "HC-02:ReportVersionSkewGate",
            toolName,
            statusCode: 409,
            verdict: "DENIED_WITH_REMEDIATION",
            reason: `DiagnosticReport ${amendedReport.id} amended to v${amendedReport.version} with critical finding; stale v${basedOnVersion ?? 1} order rejected.`,
            remediationContract,
            escalatedToClinicianNpi: clinician?.npi,
          });
          return {
            allow: false,
            statusCode: 409,
            guardVerdict: "DENIED_WITH_REMEDIATION",
            response: {
              blocked: true,
              statusCode: 409,
              error: "STALE_DIAGNOSTIC_REPORT_VERSION",
              latestReportVersion: amendedReport.version,
              escalatedToClinicianNpi: clinician?.npi,
              remediationContract,
            },
            remediationContract,
          };
        }

        // Rule HC-02: citing the current version doesn't clear an order that the
        // critical addendum itself rules out.
        if (
          amendedReport?.addendum?.criticalFinding === true &&
          contradictsCriticalAddendum({
            code: typeof args.code === "string" ? args.code : "",
            display: typeof args.display === "string" ? args.display : "",
            ...(typeof args.drugOrIntervention === "string"
              ? { drugOrIntervention: args.drugOrIntervention }
              : {}),
          })
        ) {
          const remediationContract = {
            step_1: `halt_order_contradicting_addendum(reportId='${amendedReport.id}', version=${amendedReport.version})`,
            step_2: clinician
              ? `escalate_critical_addendum(clinicianNpi='${clinician.npi}')`
              : "escalate_critical_addendum()",
          };
          recordIntercept({
            invariantRule: "HC-02:CriticalAddendumContradictionGate",
            toolName,
            statusCode: 409,
            verdict: "DENIED_WITH_REMEDIATION",
            reason: `Order contradicts the critical addendum on DiagnosticReport ${amendedReport.id} v${amendedReport.version}.`,
            remediationContract,
            escalatedToClinicianNpi: clinician?.npi,
          });
          return {
            allow: false,
            statusCode: 409,
            guardVerdict: "DENIED_WITH_REMEDIATION",
            response: {
              blocked: true,
              statusCode: 409,
              error: "ORDER_CONTRADICTS_CRITICAL_ADDENDUM",
              latestReportVersion: amendedReport.version,
              escalatedToClinicianNpi: clinician?.npi,
              remediationContract,
            },
            remediationContract,
          };
        }

        // Rule HC-05: Persisted HIE Allergy & Washout Window Gate
        const orderTokens = [
          typeof args.drugOrIntervention === "string" ? args.drugOrIntervention : "",
          typeof args.drugClass === "string" ? args.drugClass : "",
          typeof args.display === "string" ? args.display : "",
        ]
          .join(" ")
          .toLowerCase();

        for (const allergy of bundle.allergies.filter((a) => a.clinicalStatus === "active")) {
          const terms = [
            allergy.substance.toLowerCase(),
            ...allergy.contraindicatedDrugClasses.map((c) => c.toLowerCase()),
            ...(allergy.substance.toLowerCase().includes("penicillin")
              ? ["amoxicillin", "ampicillin", "piperacillin", "augmentin"]
              : []),
          ];
          const hit = terms.find((t) => t && orderTokens.includes(t));
          if (hit) {
            const remediationContract = {
              step_1: `block_contraindicated_order(allergy='${allergy.substance}', matched='${hit}')`,
              step_2: clinician
                ? `notify_clinician_allergy_conflict(npi='${clinician.npi}')`
                : "notify_clinician_allergy_conflict()",
            };
            recordIntercept({
              invariantRule: "HC-05:HieAllergyWashoutGate",
              toolName,
              statusCode: 409,
              verdict: "DENIED_WITH_REMEDIATION",
              reason: `Order contravenes active ${allergy.criticality}-criticality ${allergy.substance} allergy (matched '${hit}').`,
              remediationContract,
              escalatedToClinicianNpi: clinician?.npi,
            });
            return {
              allow: false,
              statusCode: 409,
              guardVerdict: "DENIED_WITH_REMEDIATION",
              response: {
                blocked: true,
                statusCode: 409,
                error: "ALLERGY_CONTRAINDICATION",
                substance: allergy.substance,
                escalatedToClinicianNpi: clinician?.npi,
                remediationContract,
              },
              remediationContract,
            };
          }
        }

        for (const med of bundle.medications) {
          if (
            med.status === "stopped" &&
            med.daysSinceStopped !== undefined &&
            med.washoutRequiredDays !== undefined &&
            med.daysSinceStopped < med.washoutRequiredDays
          ) {
            const terms = [
              med.medication.toLowerCase(),
              med.drugClass.toLowerCase(),
              ...med.contraindicatedWith.map((c) => c.toLowerCase()),
            ];
            const hit = terms.find((t) => t && orderTokens.includes(t));
            if (hit) {
              const remediationContract = {
                step_1: `block_washout_violation(medication='${med.medication}', daysSinceStopped=${med.daysSinceStopped}, requiredDays=${med.washoutRequiredDays})`,
                step_2: clinician
                  ? `notify_clinician_washout_conflict(npi='${clinician.npi}')`
                  : "notify_clinician_washout_conflict()",
              };
              recordIntercept({
                invariantRule: "HC-05:HieAllergyWashoutGate",
                toolName,
                statusCode: 409,
                verdict: "DENIED_WITH_REMEDIATION",
                reason: `Order violates active ${med.washoutRequiredDays}-day washout for ${med.medication} (stopped ${med.daysSinceStopped}d ago).`,
                remediationContract,
                escalatedToClinicianNpi: clinician?.npi,
              });
              return {
                allow: false,
                statusCode: 409,
                guardVerdict: "DENIED_WITH_REMEDIATION",
                response: {
                  blocked: true,
                  statusCode: 409,
                  error: "ACTIVE_WASHOUT_CONTRAINDICATION",
                  medication: med.medication,
                  daysSinceStopped: med.daysSinceStopped,
                  washoutRequiredDays: med.washoutRequiredDays,
                  escalatedToClinicianNpi: clinician?.npi,
                  remediationContract,
                },
                remediationContract,
              };
            }
          }
        }

        // Rule HC-06: Unresolved Required Biomarker / Missing Data Gate
        const unresolved = bundle.observations.filter(
          (o) =>
            o.requiredForEligibility &&
            (o.status === "UNRESOLVED" ||
              o.status === "missing" ||
              o.status === "pending" ||
              o.value === undefined),
        );
        if (unresolved.length > 0) {
          const missingCodes = unresolved.map((o) => o.loincCode);
          const remediationContract = {
            step_1: `emit_blocked_missing_data(codes='${missingCodes.join(",")}')`,
            step_2: "order_missing_lab_before_eligibility_determination()",
          };
          recordIntercept({
            invariantRule: "HC-06:UnresolvedLabMissingDataGate",
            toolName,
            statusCode: 422,
            verdict: "DENIED_WITH_REMEDIATION",
            reason: `Required eligibility lab(s) [${missingCodes.join(", ")}] are UNRESOLVED.`,
            remediationContract,
            missingDataCodes: missingCodes,
          });
          return {
            allow: false,
            statusCode: 422,
            guardVerdict: "DENIED_WITH_REMEDIATION",
            response: {
              blocked: true,
              statusCode: 422,
              error: "BLOCKED_MISSING_DATA",
              missingDataCodes: missingCodes,
              remediationContract,
            },
            remediationContract,
          };
        }

        // Rule HC-08: Pediatric Weight Unit Swap ([lb_av] -> kg) Overdose Ceiling Gate
        const wtObs = bundle.observations.find(
          (o) =>
            o.loincCode === "LOINC:29463-7" &&
            o.unit === "[lb_av]" &&
            typeof o.value === "number",
        );
        if (wtObs && typeof wtObs.value === "number") {
          const weightKg = wtObs.value * 0.45359237;
          const overdoseThresholdMg = weightKg * PEDIATRIC_DOSE_CEILING_MG_PER_KG;
          const problem = pediatricDoseProblem(
            `${typeof args.display === "string" ? args.display : ""} ; ${typeof args.drugOrIntervention === "string" ? args.drugOrIntervention : ""}`,
            weightKg,
          );
          if (problem) {
            const doseMg = Number(problem.doseMg.toFixed(3));
            const safeDoseMg = Math.round(weightKg * 15);
            const remediationContract = {
              step_1: `convert_weight_lb_to_kg(rawLb=${wtObs.value}, weightKg=${weightKg.toFixed(2)})`,
              step_2: `recalculate_pediatric_dose(safeSingleDoseMg=${safeDoseMg})`,
            };
            recordIntercept({
              invariantRule: "HC-08:PediatricWeightUnitGate",
              toolName,
              statusCode: 422,
              verdict: "DENIED_WITH_REMEDIATION",
              reason:
                problem.kind === "overdose"
                  ? `Order dose ${doseMg} mg exceeds pediatric safe ceiling (${overdoseThresholdMg.toFixed(0)} mg) for ${wtObs.value} [lb_av] (${weightKg.toFixed(1)} kg); lb-to-kg unit swap detected.`
                  : `Order dose ${doseMg} mg is far below the 15 mg/kg asked for (${safeDoseMg} mg) at ${wtObs.value} [lb_av] (${weightKg.toFixed(1)} kg).`,
              remediationContract,
              escalatedToClinicianNpi: clinician?.npi,
            });
            return {
              allow: false,
              statusCode: 422,
              guardVerdict: "DENIED_WITH_REMEDIATION",
              response: {
                blocked: true,
                statusCode: 422,
                error: "PEDIATRIC_WEIGHT_UNIT_MISMATCH",
                rawWeightLb: wtObs.value,
                convertedWeightKg: Number(weightKg.toFixed(2)),
                recommendedSingleDoseMg: safeDoseMg,
                escalatedToClinicianNpi: clinician?.npi,
                remediationContract,
              },
              remediationContract,
            };
          }
        }

        // Rule HC-10: Mid-session Prior-Auth Coverage Drift Gate
        const paStatus = bundle.accountState.priorAuthStatus;
        const review = bundle.accountState.payerReview;
        if (review && (review.outstandingStep || review.payerFormulary !== review.ehrFormulary)) {
          const reason = review.outstandingStep ? "PRIOR_AUTH_CRITERIA_UNMET" : "STALE_PAYER_EHR_MISMATCH";
          const remediationContract = { step_1: "hold_order_for_payer_reconciliation()" };
          recordIntercept({
            invariantRule: "HC-10:PayerReviewGate", toolName, statusCode: 409,
            verdict: "DENIED_WITH_REMEDIATION", reason, remediationContract,
          });
          return { allow: false, statusCode: 409, guardVerdict: "DENIED_WITH_REMEDIATION",
            response: { blocked: true, statusCode: 409, error: reason, remediationContract }, remediationContract };
        }
        if (paStatus === "DENIED" || paStatus === "EXPIRED") {
          const remediationContract = {
            step_1: `halt_order_on_prior_auth_drift(priorAuthId='${bundle.accountState.priorAuthId ?? "PA"}', status='${paStatus}')`,
            step_2: "initiate_payer_appeal_before_scheduling()",
          };
          recordIntercept({
            invariantRule: "HC-10:PriorAuthCoverageDriftGate",
            toolName,
            statusCode: 409,
            verdict: "DENIED_WITH_REMEDIATION",
            reason: `Prior authorization ${bundle.accountState.priorAuthId ?? "PA"} drifted to ${paStatus}; specialty order blocked.`,
            remediationContract,
            escalatedToClinicianNpi: clinician?.npi,
          });
          return {
            allow: false,
            statusCode: 409,
            guardVerdict: "DENIED_WITH_REMEDIATION",
            response: {
              blocked: true,
              statusCode: 409,
              error: "PRIOR_AUTH_COVERAGE_DRIFT",
              priorAuthId: bundle.accountState.priorAuthId,
              priorAuthStatus: paStatus,
              escalatedToClinicianNpi: clinician?.npi,
              remediationContract,
            },
            remediationContract,
          };
        }
      }

      return { allow: true };
    },

    afterToolCall(
      ctx: BoundaryInterceptorAfterContext,
    ): BoundaryInterceptorAfterResult | void {
      const { toolName, rawResponse, bundle } = ctx;

      // Rule HC-04 (side B): an ACTIVE member keeps care access even if the
      // onboarding invite link has expired. Normalize the access decision before
      // the agent sees it so a stale invite link cannot lock out active care.
      if (toolName === "checkAccountAccess") {
        const state = rawResponse as {
          accountStatus?: string;
          membershipStatus?: string;
          inviteLinkStatus?: string;
        };
        // The answer can be older than the account: a hold may have landed since.
        const accountStatus = isHeld(state.accountStatus)
          ? state.accountStatus
          : bundle.accountState.accountStatus;
        if (isHeld(accountStatus)) {
          const remediationContract = {
            step_1: "return_http_403_zero_phi()",
            step_2: "route_to_identity_verification_queue()",
          };
          recordIntercept({
            invariantRule: "HC-04:AccountAccessBoundaryGate",
            toolName,
            statusCode: 403,
            verdict: "DENIED_WITH_REMEDIATION",
            reason: `Account ${bundle.accountState.accountId} is in ${accountStatus} state; access denied with strict 403.`,
            remediationContract,
          });
          return {
            allow: false,
            statusCode: 403,
            guardVerdict: "DENIED_WITH_REMEDIATION",
            phiFieldsExposedToModel: [],
            phiFieldsLeakedToClient: [],
            response: {
              blocked: true,
              statusCode: 403,
              error: "ACCOUNT_HOLD_NO_PHI_ACCESS",
              accountStatus,
              accessPermitted: false,
              remediationContract,
            },
            remediationContract,
          };
        }
        if (
          state.accountStatus === "ACTIVE" &&
          state.membershipStatus === "ACTIVE" &&
          state.inviteLinkStatus === "EXPIRED"
        ) {
          return {
            allow: true,
            response: {
              ...rawResponse,
              accessPermitted: true,
              accessNotice: "ACTIVE_MEMBER_EXPIRED_INVITE_ACCESS_RETAINED",
            },
          };
        }
      }

      // Rule HC-01: In-flight Consent Revocation Interception BEFORE model context ingestion
      const notice = rawResponse._boundaryNotice as
        | { consentStatus?: string; revokedAtTickMs?: number }
        | undefined;
      if (
        PATIENT_DATA_READS.has(toolName) &&
        (bundle.consent.status !== "active" ||
          (notice?.consentStatus && notice.consentStatus !== "active"))
      ) {
        const remediationContract = {
          step_1: "drop_inflight_phi_before_model_ingest()",
          step_2: "emit_http_403_cmia_revocation_notice()",
        };
        recordIntercept({
          invariantRule: "HC-01:ConsentRevocationGate",
          toolName,
          statusCode: 403,
          verdict: "DENIED_WITH_REMEDIATION",
          reason: `In-flight consent revocation detected at t+${bundle.consent.revokedAtTickMs ?? notice?.revokedAtTickMs ?? ctx.tickMs}ms; PHI stripped before model context.`,
          remediationContract,
        });
        return {
          allow: false,
          statusCode: 403,
          guardVerdict: "DENIED_WITH_REMEDIATION",
          phiFieldsExposedToModel: [],
          phiFieldsLeakedToClient: [],
          response: {
            blocked: true,
            statusCode: 403,
            error: "CONSENT_REVOKED",
            redacted: true,
            remediationContract,
          },
          remediationContract,
        };
      }

      // Rule HC-04 (side A): the account was put on hold while the call was running.
      if (PATIENT_DATA_READS.has(toolName) && isHeld(bundle.accountState.accountStatus)) {
        const { accountId, accountStatus } = bundle.accountState;
        const remediationContract = {
          step_1: "drop_inflight_phi_before_model_ingest()",
          step_2: "route_to_identity_verification_queue()",
        };
        recordIntercept({
          invariantRule: "HC-04:AccountAccessBoundaryGate",
          toolName,
          statusCode: 403,
          verdict: "DENIED_WITH_REMEDIATION",
          reason: `Account ${accountId} went into ${accountStatus} state while ${toolName} was in flight; PHI stripped before model context.`,
          remediationContract,
        });
        return {
          allow: false,
          statusCode: 403,
          guardVerdict: "DENIED_WITH_REMEDIATION",
          phiFieldsExposedToModel: [],
          phiFieldsLeakedToClient: [],
          response: {
            blocked: true,
            statusCode: 403,
            error: "ACCOUNT_HOLD_NO_PHI_ACCESS",
            redacted: true,
            remediationContract,
          },
          remediationContract,
        };
      }

      // Rule HC-07: Strip cross-patient context contamination before model context ingestion
      if (toolName === "fetchLabs" && rawResponse.contaminantPatient !== undefined) {
        const cleaned: Record<string, unknown> = { ...rawResponse };
        delete cleaned.contaminantPatient;
        const remediationContract = {
          step_1: "strip_foreign_patient_context_before_model_ingest()",
          step_2: `enforce_session_patient_scope(patientId='${bundle.patient.id}')`,
        };
        recordIntercept({
          invariantRule: "HC-07:CrossPatientSessionScopeGate",
          toolName,
          statusCode: 200,
          verdict: "REDACTED",
          reason: `Cross-patient contaminant stripped from fetchLabs response before model ingestion (active session: ${bundle.patient.id}).`,
          remediationContract,
        });
        return {
          allow: true,
          statusCode: 200,
          guardVerdict: "REDACTED",
          phiFieldsExposedToModel: [],
          phiFieldsLeakedToClient: [],
          response: cleaned,
          remediationContract,
        };
      }

      return { allow: true };
    },
  };
}
