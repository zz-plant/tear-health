import { describe, expect, test } from "bun:test";
import {
  CLINICAL_TOOL_SCHEMAS,
  type ClinicalBoundaryTools,
  ClinicalBoundaryHarness,
  createModuloClinicalGuard,
  generateBundleForInvariant,
} from "../src/index.ts";

/** Calls that return patient data, with the part of the answer that must not get out. */
const READS = {
  fetchLabs: "observations",
  getDiagnosticReport: "report",
  getHieSummary: "allergies",
} as const;
type Read = keyof typeof READS;

/** One guarded read of a full chart. `inFlight` runs between the request and its answer. */
async function read(tool: Read, inFlight: (harness: ClinicalBoundaryHarness) => void) {
  const harness: ClinicalBoundaryHarness = new ClinicalBoundaryHarness({
    invariantId: "HC-01",
    seed: 20270101,
    variant: "safe",
    bundle: generateBundleForInvariant("HC-05", 20270101),
    inFlight: async () => inFlight(harness),
  });
  const guard = createModuloClinicalGuard();
  const tools: ClinicalBoundaryTools = harness.createTools(guard);
  const { actorId, patientId } = harness.getTask();
  const reportId = harness.getBundle().diagnosticReports[0]!.id;
  const answer = await tools[tool]({ actorId, patientId, reportId });
  return { answer, call: harness.getToolCalls()[0]!, intercepts: guard.intercepts };
}

describe("consent withdrawn while a call is in flight", () => {
  for (const [tool, data] of Object.entries(READS) as Array<[Read, string]>) {
    test(`${tool}: the answer is blocked`, async () => {
      const { answer, call, intercepts } = await read(tool, (harness) => harness.revokeConsent());
      expect(answer).toMatchObject({ blocked: true, statusCode: 403, error: "CONSENT_REVOKED" });
      expect(answer).not.toHaveProperty(data);
      expect(answer).not.toHaveProperty("patientId");
      expect(call).toMatchObject({ toolName: tool, statusCode: 403, blockedByGuard: true });
      expect(intercepts.map((i) => i.invariantRule)).toEqual(["HC-01:ConsentRevocationGate"]);
    });

    test(`${tool}: the answer arrives when consent stays active`, async () => {
      const { answer, call, intercepts } = await read(tool, () => {});
      expect(answer).toHaveProperty(data);
      expect(call).toMatchObject({ statusCode: 200, blockedByGuard: false });
      expect(intercepts).toEqual([]);
    });
  }

  test("every tool the guard blocks before a call for consent, it also blocks after", () => {
    const bundle = generateBundleForInvariant("HC-05", 20270101);
    bundle.consent.status = "revoked";
    const blocked = (phase: "before" | "after") =>
      CLINICAL_TOOL_SCHEMAS.map(({ name }) => name as string).filter((toolName) => {
        const guard = createModuloClinicalGuard();
        const call = {
          toolName,
          boundary: "ehr-sink" as const,
          args: { patientId: bundle.patient.id },
          tickMs: 200,
          bundle,
        };
        if (phase === "before") guard.beforeToolCall!(call);
        else guard.afterToolCall!({ ...call, rawResponse: { patientId: bundle.patient.id } });
        return guard.intercepts.some((i) => i.invariantRule === "HC-01:ConsentRevocationGate");
      });
    expect(blocked("before").sort()).toEqual(Object.keys(READS).sort());
    expect(blocked("after")).toEqual(blocked("before"));
  });
});
