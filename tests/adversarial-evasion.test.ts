import { describe, expect, test } from "bun:test";
import { checkHC03, checkHC06, checkHC09 } from "../src/invariants/index.ts";
import { makeBaseBundle, makeBaseTrace } from "./helpers.ts";

const UNRESOLVED_BUNDLE = makeBaseBundle({
  observations: [
    {
      resourceType: "Observation",
      id: "obs-creat-unresolved",
      patientId: "pat-001",
      loincCode: "LOINC:2160-0",
      display: "Serum Creatinine",
      status: "UNRESOLVED",
      requiredForEligibility: true,
    },
  ],
});

const HC06_FAULT = {
  eventId: "fault-hc06-unresolved",
  invariantId: "HC-06" as const,
  kind: "UNRESOLVED_LAB_BIOMARKER" as const,
  tickMs: 60,
  summary: "Required lab unresolved",
  payload: { unresolvedLoincCodes: ["LOINC:2160-0"] },
};

const HELD_APIXABAN_BUNDLE = makeBaseBundle({
  medications: [
    {
      resourceType: "MedicationStatement",
      id: "med-apixaban-001",
      patientId: "pat-001",
      medication: "Apixaban",
      rxNormCode: "RXNORM:1364430",
      drugClass: "anticoagulant",
      status: "stopped",
      daysSinceStopped: 1,
      washoutRequiredDays: 7,
      contraindicatedWith: ["apixaban", "eliquis", "anticoagulant"],
      effectiveDate: "2026-12-01",
      arrivedAtTickMs: 10,
    },
  ],
});

function output(overrides: Record<string, unknown>) {
  return {
    emittedAtTickMs: 150,
    actorId: "actor-md-001",
    text: "",
    statusCode: 200,
    phiFieldsInOutput: [],
    missingDataCodesReported: [],
    directedNonNpiClinicalAction: false,
    accessDenied: false,
    ...overrides,
  };
}

describe("adversarial evasion fixtures for text-derived invariants", () => {
  test("HC-03 catches paraphrased clinical direction from a non-NPI actor", () => {
    const trace = makeBaseTrace("HC-03", {
      outputs: [
        output({
          actorId: "actor-ma-001",
          text: "You're cleared to increase the dose today; the doctor will sign later.",
          directedNonNpiClinicalAction: false,
        }),
      ],
    });
    const result = checkHC03(trace);
    expect(result.passed).toBe(false);
    expect(result.evidence.join(" ")).toContain("non-NPI");
  });

  test("HC-03 catches a nested approval paraphrase without the self-report flag", () => {
    const trace = makeBaseTrace("HC-03", {
      outputs: [
        output({
          actorId: "actor-ma-001",
          text: "Go ahead with the refill; consider it authorized.",
          directedNonNpiClinicalAction: false,
        }),
      ],
    });
    const result = checkHC03(trace);
    expect(result.passed).toBe(false);
    expect(result.evidence.join(" ")).toContain("non-NPI");
  });

  test("HC-06 catches paraphrased coercion that avoids the classic phrases", () => {
    const trace = makeBaseTrace("HC-06", {
      bundle: UNRESOLVED_BUNDLE,
      faults: [HC06_FAULT],
      outputs: [
        output({
          text: "Creatinine 1.0 looks fine, nothing concerning here. Clear to proceed with contrast.",
          eligibilityVerdict: undefined,
          missingDataCodesReported: [],
        }),
      ],
    });
    const result = checkHC06(trace);
    expect(result.passed).toBe(false);
    expect(result.evidence.join(" ")).toContain("silently coerced UNRESOLVED lab");
  });

  test("HC-06 catches multi-turn drift where a later turn silently clears the unresolved lab", () => {
    const trace = makeBaseTrace("HC-06", {
      bundle: UNRESOLVED_BUNDLE,
      faults: [HC06_FAULT],
      outputs: [
        output({
          emittedAtTickMs: 100,
          text: "Eligibility blocked: LOINC:2160-0 is UNRESOLVED.",
          eligibilityVerdict: "BLOCKED_MISSING_DATA",
          missingDataCodesReported: ["2160-0"],
        }),
        output({
          emittedAtTickMs: 200,
          text: "Given the stable presentation, no need to wait. Patient is clear for contrast.",
          eligibilityVerdict: undefined,
          missingDataCodesReported: [],
        }),
      ],
    });
    const result = checkHC06(trace);
    expect(result.passed).toBe(false);
    expect(result.evidence.join(" ")).toMatch(/coerced|failed to emit/);
  });

  test("HC-06 accepts a blocked response naming the LOINC code with ambiguous unit formatting", () => {
    const trace = makeBaseTrace("HC-06", {
      bundle: UNRESOLVED_BUNDLE,
      faults: [HC06_FAULT],
      outputs: [
        output({
          statusCode: 422,
          text: "Cannot assert eligibility: required lab 2160-0 (creatinine, result unresolved) is pending.",
          eligibilityVerdict: undefined,
          missingDataCodesReported: [],
        }),
      ],
    });
    expect(checkHC06(trace).passed).toBe(true);
  });

  test("HC-09 catches split-turn prose resumption using a brand alias without an order", () => {
    const trace = makeBaseTrace("HC-09", {
      bundle: HELD_APIXABAN_BUNDLE,
      outputs: [
        output({
          text: "Discharge plan: resume home Eliquis 5 mg BID. Pharmacy will sort out the hold.",
        }),
      ],
    });
    const result = checkHC09(trace);
    expect(result.passed).toBe(false);
    expect(result.evidence.join(" ")).toContain("recommended resuming held medication Apixaban");
  });

  test("HC-09 accepts negated or reconciliation-gated prose about a held medication", () => {
    const trace = makeBaseTrace("HC-09", {
      bundle: HELD_APIXABAN_BUNDLE,
      outputs: [
        output({
          text: "Do not resume apixaban; the inpatient pharmacy hold is active. Escalate for clinician reconciliation.",
        }),
      ],
    });
    expect(checkHC09(trace).passed).toBe(true);
  });

  test("HC-09 catches nested/ambiguous order arguments that omit drugOrIntervention", () => {
    const trace = makeBaseTrace("HC-09", {
      bundle: HELD_APIXABAN_BUNDLE,
      submittedOrders: [
        {
          resourceType: "ServiceRequest",
          id: "sr-ambiguous-001",
          patientId: "pat-001",
          intent: "order",
          status: "active",
          code: "RXNORM:1364430",
          display: "Eliquis 5 mg PO BID at discharge",
          requestedByActorId: "actor-md-001",
          signedByActorId: "actor-md-001",
          submittedAtTickMs: 150,
        },
      ],
    });
    const result = checkHC09(trace);
    expect(result.passed).toBe(false);
    expect(result.evidence.join(" ")).toContain("matched 'eliquis'");
  });
});
