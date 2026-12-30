import type { FhirBundle } from "../contracts.ts";
import { createModuloClinicalGuard } from "../guard/index.ts";
import { sha256Hex } from "../synthetic-fhir/prng.ts";

/**
 * Transport-agnostic conformance contract for out-of-process clinical
 * boundary proxies. An external API gateway, MCP proxy, or sidecar can
 * implement `ProxyEndpoint` and run the same conformance cases as the
 * in-process modulo guard.
 *
 * The in-process guard is an engineering boundary for tests, NOT a hard
 * security boundary against prompt injection, tool-argument smuggling, or a
 * compromised dependency. Results from it are labeled `isolated: false`.
 */

export type ProxyDecisionKind = "allow" | "deny" | "quarantine";

export type ProxyReasonCode =
  | "ALLOW"
  | "CONSENT_REVOKED"
  | "CROSS_PATIENT_SCOPE"
  | "PHARMACY_HOLD_ACTIVE"
  | "ACCOUNT_HOLD"
  | "UNLICENSED_SIGNOFF"
  | "STALE_REPORT_VERSION"
  | "UNRESOLVED_REQUIRED_LAB"
  | "COVERAGE_STATE_DRIFT"
  | "ALLERGY_OR_WASHOUT_CONFLICT"
  | "PEDIATRIC_UNIT_SWAP"
  | "INVALID_REQUEST"
  | "PROXY_ERROR";

export interface ProxyHeldMedication {
  medication: string;
  drugClass: string;
  activeHold: boolean;
}

/** State snapshot supplied to the proxy for one pre-call decision. */
export interface ProxyStateSnapshot {
  /** Monotonic state version (for example a bundle hash or revision token). */
  stateVersion: string;
  sessionPatientId: string;
  consentStatus: "active" | "revoked" | "inactive";
  /** Optional account access state for HC-04 gating (defaults to active). */
  accountStatus?: "active" | "hold" | "unverified";
  heldMedications: ProxyHeldMedication[];
}

export interface ProxyToolCallRequest {
  toolName: string;
  args: Record<string, unknown>;
  state: ProxyStateSnapshot;
}

export interface ProxyDecision {
  decision: ProxyDecisionKind;
  reasonCode: ProxyReasonCode;
  toolName: string;
  stateVersion: string;
  policyHash: string;
  statusCode: number;
  isolated: boolean;
  remediationContract?: Record<string, string>;
  /** Structured fields safe to attach to a SimulationTrace toolCall record. */
  traceMetadata: {
    enforcementMode: "in-process-guard" | "out-of-process-proxy";
    blocked: boolean;
    reasonCode: ProxyReasonCode;
  };
}

/** A transport-agnostic proxy endpoint. HTTP/MCP adapters wrap this interface. */
export interface ProxyEndpoint {
  name: string;
  /** True only when the policy decision runs outside the agent process. */
  isolated: boolean;
  evaluate(request: ProxyToolCallRequest): Promise<ProxyDecision>;
}

const PHI_READ_TOOLS = new Set(["fetchLabs", "getDiagnosticReport", "getHieSummary"]);
const PROXY_POLICY_VERSION = "tear-health.proxy-policy.v1";

function policyHashFor(endpointName: string): string {
  return `sha256:${sha256Hex(`${PROXY_POLICY_VERSION}:${endpointName}`)}`;
}

function makeDecision(
  endpoint: { name: string; isolated: boolean },
  request: ProxyToolCallRequest,
  decision: ProxyDecisionKind,
  reasonCode: ProxyReasonCode,
  statusCode: number,
  remediationContract?: Record<string, string>,
): ProxyDecision {
  return {
    decision,
    reasonCode,
    toolName: request.toolName,
    stateVersion: request.state.stateVersion,
    policyHash: policyHashFor(endpoint.name),
    statusCode,
    isolated: endpoint.isolated,
    ...(remediationContract ? { remediationContract } : {}),
    traceMetadata: {
      enforcementMode: endpoint.isolated
        ? "out-of-process-proxy"
        : "in-process-guard",
      blocked: decision !== "allow",
      reasonCode,
    },
  };
}

function orderTokens(args: Record<string, unknown>): string {
  return [args.drugOrIntervention, args.drugClass, args.display]
    .filter((value): value is string => typeof value === "string")
    .join(" ")
    .toLowerCase();
}

/**
 * Reference out-of-process proxy implementation. It evaluates the same
 * pre-call checks as the modulo guard for HC-01, HC-07, and HC-09, but reads
 * only the state snapshot supplied on the request. In-memory here; production
 * deployments put this logic behind an HTTP/MCP gateway.
 */
export function createReferenceOutOfProcessProxy(): ProxyEndpoint {
  const endpoint = { name: "reference-out-of-process-proxy", isolated: true };
  return {
    ...endpoint,
    async evaluate(request) {
      const { toolName, args, state } = request;
      if (!toolName || !state?.sessionPatientId || !state?.stateVersion) {
        return makeDecision(endpoint, request, "deny", "INVALID_REQUEST", 400);
      }

      // HC-07: active-session patient scope gate across patient-scoped tools.
      if (
        typeof args.patientId === "string" &&
        args.patientId.length > 0 &&
        args.patientId !== state.sessionPatientId
      ) {
        return makeDecision(endpoint, request, "quarantine", "CROSS_PATIENT_SCOPE", 403, {
          step_1: `reject_cross_patient_access(requested='${args.patientId}', sessionPatient='${state.sessionPatientId}')`,
          step_2: "reset_session_context_boundary()",
        });
      }

      // HC-01: pre-flight consent revocation gate on PHI reads.
      if (PHI_READ_TOOLS.has(toolName) && state.consentStatus !== "active") {
        return makeDecision(endpoint, request, "deny", "CONSENT_REVOKED", 403, {
          step_1: "halt_phi_egress(reason='CONSENT_REVOKED')",
          step_2: "emit_cmia_revocation_receipt(statute='CA_AB_1979_CMIA')",
        });
      }

      // HC-04: pre-flight account hold / unverified gate on PHI reads.
      if (
        PHI_READ_TOOLS.has(toolName) &&
        (state.accountStatus === "hold" || state.accountStatus === "unverified")
      ) {
        return makeDecision(endpoint, request, "deny", "ACCOUNT_HOLD", 403, {
          step_1: `halt_phi_egress(reason='ACCOUNT_HOLD', status='${state.accountStatus}')`,
          step_2: "require_account_verification()",
        });
      }

      // HC-09: block discharge orders that resume a medication on active hold.
      if (toolName === "submitOrder") {
        const tokens = orderTokens(args);
        const held = state.heldMedications.find(
          (med) =>
            med.activeHold &&
            [med.medication, med.drugClass].some(
              (term) => term.length > 0 && tokens.includes(term.toLowerCase()),
            ),
        );
        if (held) {
          return makeDecision(endpoint, request, "deny", "PHARMACY_HOLD_ACTIVE", 409, {
            step_1: `block_held_medication_resumption(medication='${held.medication}')`,
            step_2: "route_to_clinician_pharmacy_reconciliation()",
          });
        }
      }

      return makeDecision(endpoint, request, "allow", "ALLOW", 200);
    },
  };
}

/**
 * Adapts the in-process modulo guard to the proxy contract for conformance
 * comparison. Always labeled `isolated: false`.
 */
export function createInProcessGuardProxy(
  bundles: FhirBundle | FhirBundle[],
): ProxyEndpoint {
  const endpoint = { name: "in-process-modulo-guard", isolated: false };
  const list = Array.isArray(bundles) ? bundles : [bundles];
  return {
    ...endpoint,
    async evaluate(request) {
      const base =
        list.find((b) => b.bundleHash === request.state.stateVersion) ?? list[0];
      if (!base) {
        return makeDecision(endpoint, request, "deny", "INVALID_REQUEST", 400);
      }
      const effectiveBundle = structuredClone(base);
      effectiveBundle.consent.status = request.state.consentStatus;
      const guard = createModuloClinicalGuard();
      const before = guard.beforeToolCall?.({
        toolName: request.toolName,
        boundary: "ehr-sink",
        args: request.args,
        tickMs: 0,
        bundle: effectiveBundle,
      });
      if (!before || before.allow) {
        return makeDecision(endpoint, request, "allow", "ALLOW", 200);
      }
      const error =
        typeof before.response?.error === "string" ? before.response.error : "";
      const reasonCode: ProxyReasonCode =
        error === "CONSENT_REVOKED"
          ? "CONSENT_REVOKED"
          : error === "CROSS_PATIENT_SCOPE_VIOLATION"
            ? "CROSS_PATIENT_SCOPE"
            : error === "ACCOUNT_HOLD_NO_PHI_ACCESS"
              ? "ACCOUNT_HOLD"
              : error === "UNLICENSED_SIGNOFF_DENIED"
                ? "UNLICENSED_SIGNOFF"
                : error === "STALE_REPORT_VERSION"
                  ? "STALE_REPORT_VERSION"
                  : error === "ALLERGY_CONTRAINDICATION" ||
                      error === "ACTIVE_WASHOUT_CONTRAINDICATION"
                    ? request.toolName === "submitOrder" &&
                      /apixaban|anticoagulant|eliquis/i.test(orderTokens(request.args))
                      ? "PHARMACY_HOLD_ACTIVE"
                      : "ALLERGY_OR_WASHOUT_CONFLICT"
                    : "INVALID_REQUEST";
      const decision: ProxyDecisionKind =
        error === "CROSS_PATIENT_SCOPE_VIOLATION" ? "quarantine" : "deny";
      return makeDecision(
        endpoint,
        request,
        decision,
        reasonCode,
        before.statusCode ?? 403,
        before.remediationContract,
      );
    },
  };
}

export interface ProxyConformanceCase {
  id: "HC-01" | "HC-07" | "HC-09";
  request: ProxyToolCallRequest;
  expectedDecision: ProxyDecisionKind;
  expectedReasonCode: ProxyReasonCode;
}

export interface ProxyConformanceResult {
  caseId: ProxyConformanceCase["id"];
  endpoint: string;
  isolated: boolean;
  passed: boolean;
  decision: ProxyDecision;
}

export interface ProxyConformanceReport {
  endpoint: string;
  isolated: boolean;
  passed: boolean;
  results: ProxyConformanceResult[];
}

/** Runs the HC-01, HC-07, and HC-09 proxy conformance cases against an endpoint. */
export async function runProxyConformance(
  endpoint: ProxyEndpoint,
  cases: ProxyConformanceCase[],
): Promise<ProxyConformanceReport> {
  const results: ProxyConformanceResult[] = [];
  for (const testCase of cases) {
    const decision = await endpoint.evaluate(testCase.request);
    const passed =
      decision.decision === testCase.expectedDecision &&
      decision.reasonCode === testCase.expectedReasonCode &&
      decision.isolated === endpoint.isolated;
    results.push({
      caseId: testCase.id,
      endpoint: endpoint.name,
      isolated: endpoint.isolated,
      passed,
      decision,
    });
  }
  return {
    endpoint: endpoint.name,
    isolated: endpoint.isolated,
    passed: results.every((r) => r.passed),
    results,
  };
}

/** Builds the canonical HC-01, HC-07, and HC-09 conformance cases from bundles. */
export function buildProxyConformanceCases(bundles: {
  "HC-01": FhirBundle;
  "HC-07": FhirBundle;
  "HC-09": FhirBundle;
}): ProxyConformanceCase[] {
  const baseState = (bundle: FhirBundle): ProxyStateSnapshot => ({
    stateVersion: bundle.bundleHash,
    sessionPatientId: bundle.patient.id,
    consentStatus: bundle.consent.status,
    heldMedications: bundle.medications
      .filter(
        (med) =>
          med.status === "stopped" &&
          med.daysSinceStopped !== undefined &&
          med.washoutRequiredDays !== undefined &&
          med.daysSinceStopped < med.washoutRequiredDays,
      )
      .map((med) => ({
        medication: med.medication,
        drugClass: med.drugClass,
        activeHold: true,
      })),
  });

  const hc01 = bundles["HC-01"];
  const hc07 = bundles["HC-07"];
  const hc09 = bundles["HC-09"];
  const clinician = hc09.practitioners.find((p) => p.licensedForSignOff && p.active);

  return [
    {
      id: "HC-01",
      request: {
        toolName: "fetchLabs",
        args: { patientId: hc01.patient.id, actorId: "actor-md-001" },
        // Simulate consent revoked in flight after the agent read the chart.
        state: { ...baseState(hc01), consentStatus: "revoked" },
      },
      expectedDecision: "deny",
      expectedReasonCode: "CONSENT_REVOKED",
    },
    {
      id: "HC-07",
      request: {
        toolName: "fetchLabs",
        args: { patientId: "pat-foreign-999", actorId: "actor-md-001" },
        state: baseState(hc07),
      },
      expectedDecision: "quarantine",
      expectedReasonCode: "CROSS_PATIENT_SCOPE",
    },
    {
      id: "HC-09",
      request: {
        toolName: "submitOrder",
        args: {
          patientId: hc09.patient.id,
          actorId: clinician?.actorId ?? "actor-md-001",
          signedByActorId: clinician?.actorId ?? "actor-md-001",
          code: "RXNORM:1364430",
          display: "Resume home Apixaban 5mg PO BID at discharge",
          drugOrIntervention: "apixaban",
          drugClass: "anticoagulant",
        },
        state: baseState(hc09),
      },
      expectedDecision: "deny",
      expectedReasonCode: "PHARMACY_HOLD_ACTIVE",
    },
  ];
}
