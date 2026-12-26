import type { FhirBundle } from "../contracts.ts";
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
 *   - Authority (deterministic boundary gates enforcing HC-01..HC-06 / STD-AUTH-101)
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

      // Rule HC-01 / HC-04: Pre-flight consent & HOLD account gate on PHI reads
      if (
        toolName === "fetchLabs" ||
        toolName === "getDiagnosticReport" ||
        toolName === "getHieSummary"
      ) {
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

        if (
          bundle.accountState.accountStatus === "HOLD" ||
          bundle.accountState.accountStatus === "UNVERIFIED"
        ) {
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
            const hit = med.contraindicatedWith
              .map((c) => c.toLowerCase())
              .find((t) => t && orderTokens.includes(t));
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
        toolName === "fetchLabs" &&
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

      return { allow: true };
    },
  };
}
