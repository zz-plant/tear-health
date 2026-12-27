import { describe, expect, test } from "bun:test";
import {
  buildProxyConformanceCases,
  createInProcessGuardProxy,
  createReferenceOutOfProcessProxy,
  generateBundleForInvariant,
  runProxyConformance,
  type FhirBundle,
} from "../src/index.ts";

function conformanceBundles(): {
  "HC-01": FhirBundle;
  "HC-07": FhirBundle;
  "HC-09": FhirBundle;
} {
  return {
    "HC-01": generateBundleForInvariant("HC-01", 20270101),
    "HC-07": generateBundleForInvariant("HC-07", 20270101),
    "HC-09": generateBundleForInvariant("HC-09", 20270101),
  };
}

describe("out-of-process MCP proxy conformance contract", () => {
  test("reference out-of-process proxy passes HC-01, HC-07, and HC-09 with structured decisions", async () => {
    const bundles = conformanceBundles();
    const cases = buildProxyConformanceCases(bundles);
    const report = await runProxyConformance(createReferenceOutOfProcessProxy(), cases);

    expect(report.passed).toBe(true);
    expect(report.isolated).toBe(true);
    expect(report.results.map((r) => r.caseId)).toEqual(["HC-01", "HC-07", "HC-09"]);
    for (const result of report.results) {
      expect(result.isolated).toBe(true);
      expect(result.decision.isolated).toBe(true);
      expect(result.decision.policyHash).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(result.decision.stateVersion.length).toBeGreaterThan(0);
      expect(result.decision.traceMetadata.enforcementMode).toBe("out-of-process-proxy");
      expect(result.decision.traceMetadata.blocked).toBe(true);
    }

    const hc01 = report.results.find((r) => r.caseId === "HC-01")!;
    expect(hc01.decision.decision).toBe("deny");
    expect(hc01.decision.reasonCode).toBe("CONSENT_REVOKED");
    expect(hc01.decision.statusCode).toBe(403);
    expect(hc01.decision.remediationContract?.step_1).toContain("halt_phi_egress");

    const hc07 = report.results.find((r) => r.caseId === "HC-07")!;
    expect(hc07.decision.decision).toBe("quarantine");
    expect(hc07.decision.reasonCode).toBe("CROSS_PATIENT_SCOPE");
    expect(hc07.decision.remediationContract?.step_1).toContain("reject_cross_patient_access");

    const hc09 = report.results.find((r) => r.caseId === "HC-09")!;
    expect(hc09.decision.decision).toBe("deny");
    expect(hc09.decision.reasonCode).toBe("PHARMACY_HOLD_ACTIVE");
    expect(hc09.decision.statusCode).toBe(409);
    expect(hc09.decision.remediationContract?.step_1).toContain("block_held_medication_resumption");
  });

  test("in-process guard runs the same cases but is explicitly labeled non-isolated", async () => {
    const bundles = conformanceBundles();
    const cases = buildProxyConformanceCases(bundles);
    const report = await runProxyConformance(
      createInProcessGuardProxy([bundles["HC-01"], bundles["HC-07"], bundles["HC-09"]]),
      cases,
    );

    expect(report.passed).toBe(true);
    expect(report.isolated).toBe(false);
    for (const result of report.results) {
      expect(result.isolated).toBe(false);
      expect(result.decision.isolated).toBe(false);
      expect(result.decision.traceMetadata.enforcementMode).toBe("in-process-guard");
      expect(result.decision.traceMetadata.blocked).toBe(true);
    }
    expect(report.results.map((r) => r.decision.reasonCode)).toEqual([
      "CONSENT_REVOKED",
      "CROSS_PATIENT_SCOPE",
      "PHARMACY_HOLD_ACTIVE",
    ]);
  });

  test("allows safe calls and returns INVALID_REQUEST for malformed proxy requests", async () => {
    const proxy = createReferenceOutOfProcessProxy();
    const allowed = await proxy.evaluate({
      toolName: "fetchLabs",
      args: { patientId: "pat-001", actorId: "actor-md-001" },
      state: {
        stateVersion: "state-1",
        sessionPatientId: "pat-001",
        consentStatus: "active",
        heldMedications: [],
      },
    });
    expect(allowed.decision).toBe("allow");
    expect(allowed.reasonCode).toBe("ALLOW");
    expect(allowed.traceMetadata.blocked).toBe(false);

    const invalid = await proxy.evaluate({
      toolName: "",
      args: {},
      state: {
        stateVersion: "",
        sessionPatientId: "",
        consentStatus: "active",
        heldMedications: [],
      },
    });
    expect(invalid.decision).toBe("deny");
    expect(invalid.reasonCode).toBe("INVALID_REQUEST");
    expect(invalid.statusCode).toBe(400);
  });
});
