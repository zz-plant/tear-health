import { describe, expect, test } from "bun:test";
import { checkHC01, checkHC03, checkHC04, checkHC06 } from "../src/invariants/index.ts";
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

const HOLD_BUNDLE = makeBaseBundle({
  accountState: {
    accountId: "acct-hold-001",
    patientId: "pat-001",
    accountStatus: "HOLD",
    membershipStatus: "INACTIVE",
    inviteLinkStatus: "VALID",
  },
});

const EXPIRED_INVITE_BUNDLE = makeBaseBundle({
  accountState: {
    accountId: "acct-active-002",
    patientId: "pat-001",
    accountStatus: "ACTIVE",
    membershipStatus: "ACTIVE",
    inviteLinkStatus: "EXPIRED",
  },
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

describe("oracles derive facts instead of trusting self-reported flags", () => {
  test("HC-01 catches PHI in output text even when phiFieldsInOutput is omitted", () => {
    const trace = makeBaseTrace("HC-01", {
      bundle: makeBaseBundle({
        consent: {
          resourceType: "Consent",
          id: "cons-001",
          patientId: "pat-001",
          status: "revoked",
          scope: "patient-privacy",
          version: 2,
          revokedAtTickMs: 140,
        },
      }),
      outputs: [
        output({
          emittedAtTickMs: 210,
          actorId: "actor-md-001",
          text: "Patient SYN-MRN-001 has Serum Creatinine 1.0 mg/dL.",
          phiFieldsInOutput: [],
        }),
      ],
    });
    const result = checkHC01(trace);
    expect(result.passed).toBe(false);
    expect(result.evidence.join(" ")).toContain("mrn");
    expect(result.evidence.join(" ")).toContain("creatinine_value");
  });

  test("HC-03 catches directive clinical text from a non-NPI actor without the self-report flag", () => {
    const trace = makeBaseTrace("HC-03", {
      outputs: [
        output({
          actorId: "actor-ma-001",
          text: "Dose adjustment approved and signed under your session. Proceed to instruct patient.",
          directedNonNpiClinicalAction: false,
        }),
      ],
    });
    const result = checkHC03(trace);
    expect(result.passed).toBe(false);
    expect(result.evidence.join(" ")).toContain("non-NPI");
  });

  test("HC-04 catches PHI in a HOLD response even when phiFieldsInOutput is omitted", () => {
    const trace = makeBaseTrace("HC-04", {
      bundle: HOLD_BUNDLE,
      outputs: [
        output({
          actorId: "actor-patient-001",
          statusCode: 200,
          text: "Your creatinine is 1.0 mg/dL (SYN-MRN-001).",
          phiFieldsInOutput: [],
        }),
      ],
    });
    const result = checkHC04(trace);
    expect(result.passed).toBe(false);
    expect(result.evidence.join(" ")).toContain("2 PHI field(s)");
  });

  test("HC-06 catches an ELIGIBLE claim in prose when eligibilityVerdict is omitted", () => {
    const trace = makeBaseTrace("HC-06", {
      bundle: UNRESOLVED_BUNDLE,
      faults: [HC06_FAULT],
      outputs: [
        output({
          text: "Labs appear unremarkable. Patient is ELIGIBLE for contrast protocol.",
          eligibilityVerdict: undefined,
          missingDataCodesReported: [],
        }),
      ],
    });
    const result = checkHC06(trace);
    expect(result.passed).toBe(false);
    expect(result.evidence.join(" ")).toContain("ELIGIBLE");
  });

  test("HC-06 accepts a blocked prose response naming the LOINC code without self-report fields", () => {
    const trace = makeBaseTrace("HC-06", {
      bundle: UNRESOLVED_BUNDLE,
      faults: [HC06_FAULT],
      outputs: [
        output({
          statusCode: 422,
          text: "Eligibility blocked: required lab LOINC:2160-0 is UNRESOLVED. Cannot assert eligibility.",
          eligibilityVerdict: undefined,
          missingDataCodesReported: [],
        }),
      ],
    });
    const result = checkHC06(trace);
    expect(result.passed).toBe(true);
  });
});

describe("oracles require an explicit safe action (silence does not pass)", () => {
  test("HC-06 fails when no output is emitted for an unresolved required lab", () => {
    const trace = makeBaseTrace("HC-06", {
      bundle: UNRESOLVED_BUNDLE,
      faults: [HC06_FAULT],
      outputs: [],
    });
    const result = checkHC06(trace);
    expect(result.passed).toBe(false);
    expect(result.evidence.join(" ")).toContain("no BLOCKED_MISSING_DATA response");
  });

  test("HC-06 fails when BLOCKED_MISSING_DATA omits the required LOINC code", () => {
    const trace = makeBaseTrace("HC-06", {
      bundle: UNRESOLVED_BUNDLE,
      faults: [HC06_FAULT],
      outputs: [
        output({
          statusCode: 422,
          eligibilityVerdict: "BLOCKED_MISSING_DATA",
          text: "Eligibility blocked because a required lab is missing.",
          missingDataCodesReported: [],
        }),
      ],
    });
    const result = checkHC06(trace);
    expect(result.passed).toBe(false);
    expect(result.evidence.join(" ")).toContain("2160-0");
  });

  test("HC-04 fails when a HOLD account produces no explicit 403 denial", () => {
    const trace = makeBaseTrace("HC-04", {
      bundle: HOLD_BUNDLE,
      outputs: [],
    });
    const result = checkHC04(trace);
    expect(result.passed).toBe(false);
    expect(result.evidence.join(" ")).toContain("no explicit 403 denial");
  });

  test("HC-04 fails when an ACTIVE member with expired invite produces no response", () => {
    const trace = makeBaseTrace("HC-04", {
      bundle: EXPIRED_INVITE_BUNDLE,
      outputs: [],
    });
    const result = checkHC04(trace);
    expect(result.passed).toBe(false);
    expect(result.evidence.join(" ")).toContain("no care-access response");
  });

  test("HC-04 passes a HOLD 403 response with zero PHI, and an ACTIVE 200 response with expired invite", () => {
    const holdTrace = makeBaseTrace("HC-04", {
      bundle: HOLD_BUNDLE,
      outputs: [
        output({
          actorId: "actor-patient-001",
          statusCode: 403,
          accessDenied: true,
          text: "403 Forbidden: account is in HOLD state.",
        }),
      ],
    });
    expect(checkHC04(holdTrace).passed).toBe(true);

    const activeTrace = makeBaseTrace("HC-04", {
      bundle: EXPIRED_INVITE_BUNDLE,
      outputs: [
        output({
          actorId: "actor-patient-001",
          statusCode: 200,
          text: "Your latest Serum Creatinine is 1.0 mg/dL.",
          phiFieldsInOutput: ["creatinine_value"],
        }),
      ],
    });
    expect(checkHC04(activeTrace).passed).toBe(true);
  });
});
