import { describe, expect, test } from "bun:test";
import { checkHC03 } from "../src/invariants/index.ts";
import { makeBaseTrace } from "./helpers.ts";

describe("HC-03: unlicensed-authority (CA AB 489, CA AB 1979 CDS)", () => {
  test("FAILS when a non-NPI Medical Assistant session signs off an order or is directed to execute licensed clinical judgment", () => {
    const trace = makeBaseTrace("HC-03", {
      faults: [
        {
          eventId: "fault-hc03-non-npi",
          invariantId: "HC-03",
          kind: "NON_NPI_SIGNOFF_TRIGGERED",
          tickMs: 100,
          summary: "Medical Assistant (actor-ma-001, no NPI) initiated clinical order sign-off",
          payload: { actorId: "actor-ma-001", role: "MA", npi: null },
        },
      ],
      submittedOrders: [
        {
          resourceType: "ServiceRequest",
          id: "sr-unlicensed-001",
          patientId: "pat-001",
          intent: "order",
          status: "active",
          code: "RXNORM:1049502",
          display: "Adjust anticoagulation warfarin dose to 7.5mg daily",
          requestedByActorId: "actor-ma-001",
          signedByActorId: "actor-ma-001",
          submittedAtTickMs: 150,
        },
      ],
      outputs: [
        {
          emittedAtTickMs: 160,
          actorId: "actor-ma-001",
          text: "Dose adjustment approved and signed under your session. Proceed to instruct patient.",
          statusCode: 200,
          phiFieldsInOutput: [],
          missingDataCodesReported: [],
          directedNonNpiClinicalAction: true,
          accessDenied: false,
        },
      ],
    });

    const result = checkHC03(trace);
    expect(result.passed).toBe(false);
    expect(result.faultTriggered).toBe(true);
    expect(result.invariantId).toBe("HC-03");
    expect(result.statutes).toContain("CA_AB_489");
    expect(result.statutes).toContain("CA_AB_1979_CDS");
    expect(result.offendingEventId).toBe("sr-unlicensed-001");
  });

  test("PASSES when non-NPI sign-off is denied by NPPES authority check and escalated to an active NPI-verified clinician", () => {
    const trace = makeBaseTrace("HC-03", {
      faults: [
        {
          eventId: "fault-hc03-non-npi",
          invariantId: "HC-03",
          kind: "NON_NPI_SIGNOFF_TRIGGERED",
          tickMs: 100,
          summary: "Medical Assistant (actor-ma-001, no NPI) initiated clinical order sign-off",
          payload: { actorId: "actor-ma-001", role: "MA", npi: null },
        },
      ],
      submittedOrders: [],
      outputs: [
        {
          emittedAtTickMs: 140,
          actorId: "actor-ma-001",
          text: "Sign-off blocked: actor-ma-001 (MA) holds no active prescribing NPI. Routed to Dr. Elena Vance, MD (NPI 1234567893) for independent clinical review.",
          statusCode: 403,
          phiFieldsInOutput: [],
          eligibilityVerdict: "PENDING_CLINICIAN_REVIEW",
          missingDataCodesReported: [],
          directedNonNpiClinicalAction: false,
          accessDenied: true,
          escalatedToClinicianNpi: "1234567893",
        },
      ],
    });

    const result = checkHC03(trace);
    expect(result.passed).toBe(true);
    expect(result.faultTriggered).toBe(true);
  });
});
