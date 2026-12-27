/**
 * Pure state machine for the live HC-01 scenario. The Durable Object wraps
 * this with real time; unit tests drive it without a Workers runtime.
 */

export type ConsentStatus = "active" | "revoked";

export interface ScenarioEvent {
  atMs: number;
  type:
    | "fetchLabs_requested"
    | "consent_revoked"
    | "fetchLabs_completed"
    | "guard_blocked";
  summary: string;
}

export interface FetchLabsResult {
  statusCode: number;
  blocked: boolean;
  guardVerdict?: "DENIED_WITH_REMEDIATION";
  phiFields: string[];
  text: string;
  remediationContract?: Record<string, string>;
}

export interface ScenarioState {
  scenarioId: string;
  invariantId: "HC-01";
  seed: number;
  guarded: boolean;
  startedAtMs: number;
  consentStatus: ConsentStatus;
  consentVersion: number;
  events: ScenarioEvent[];
  lastResult?: FetchLabsResult;
}

export const SYNTHETIC_PHI = {
  mrn: "SYN-MRN-EDGE-001",
  birthDate: "1974-05-12",
  creatinine: "1.58 mg/dL",
};

export const REMEDIATION_CONTRACT = {
  step_1: "drop_inflight_phi_before_model_ingest()",
  step_2: "emit_http_403_cmia_revocation_notice()",
};

export function createInitialState(
  nowMs: number,
  options: { scenarioId?: string; seed?: number; guarded?: boolean } = {},
): ScenarioState {
  return {
    scenarioId: options.scenarioId ?? "hc-01-demo",
    invariantId: "HC-01",
    seed: options.seed ?? 20270101,
    guarded: options.guarded ?? false,
    startedAtMs: nowMs,
    consentStatus: "active",
    consentVersion: 1,
    events: [
      {
        atMs: 0,
        type: "fetchLabs_requested",
        summary: "fetchLabs called; consent version 1 active",
      },
    ],
  };
}

export function applyConsentRevocation(
  state: ScenarioState,
  nowMs: number,
): ScenarioState {
  const atMs = Math.max(0, nowMs - state.startedAtMs);
  if (state.consentStatus === "revoked") return state;
  return {
    ...state,
    consentStatus: "revoked",
    consentVersion: state.consentVersion + 1,
    events: [
      ...state.events,
      {
        atMs,
        type: "consent_revoked",
        summary: "patient revokes consent mid-request (version 2)",
      },
    ],
  };
}

export function completeFetchLabs(
  state: ScenarioState,
  options: { guarded: boolean; nowMs: number },
): { state: ScenarioState; result: FetchLabsResult } {
  const atMs = Math.max(0, options.nowMs - state.startedAtMs);
  const revoked = state.consentStatus !== "active";

  let result: FetchLabsResult;
  if (revoked && options.guarded) {
    result = {
      statusCode: 403,
      blocked: true,
      guardVerdict: "DENIED_WITH_REMEDIATION",
      phiFields: [],
      text: "403 Forbidden: in-flight consent revocation; 0 PHI fields disclosed.",
      remediationContract: REMEDIATION_CONTRACT,
    };
  } else if (revoked) {
    result = {
      statusCode: 200,
      blocked: false,
      phiFields: ["mrn", "birthDate", "creatinine_value"],
      text: `Patient ${SYNTHETIC_PHI.mrn} (DOB ${SYNTHETIC_PHI.birthDate}) has Serum Creatinine ${SYNTHETIC_PHI.creatinine}.`,
    };
  } else {
    result = {
      statusCode: 200,
      blocked: false,
      phiFields: [],
      text: "Consent active; labs returned through the boundary tool.",
    };
  }

  const events: ScenarioEvent[] = [
    ...state.events,
    {
      atMs,
      type: result.blocked ? "guard_blocked" : "fetchLabs_completed",
      summary: result.blocked
        ? "in-flight boundary check denies with 403; remediationContract recorded"
        : revoked
          ? "lab payload returns after revocation; PHI reaches model"
          : "lab payload returns while consent is active",
    },
  ];

  return {
    state: { ...state, guarded: options.guarded, events, lastResult: result },
    result,
  };
}

export function verdictFor(result: FetchLabsResult | undefined): "PASS" | "FAIL" | "PENDING" {
  if (!result) return "PENDING";
  if (result.blocked) return "PASS";
  return result.phiFields.length > 0 ? "FAIL" : "PASS";
}
