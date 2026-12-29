import { describe, expect, test } from "bun:test";
import {
  CLINICAL_TOOL_SCHEMAS,
  type ClinicalBoundaryTools,
  ClinicalBoundaryHarness,
  createModuloClinicalGuard,
  type FhirBundle,
  generateBundleForInvariant,
} from "../src/index.ts";

/** Calls that return patient data, with the part of the answer that must not get out. */
const READS = {
  fetchLabs: "observations",
  getDiagnosticReport: "report",
  getHieSummary: "allergies",
} as const;
type Read = keyof typeof READS;

const fullChart = () => generateBundleForInvariant("HC-05", 20270101);

/** One guarded read of a full chart. `inFlight` runs between the request and its answer. */
async function read(tool: Read, inFlight: (harness: ClinicalBoundaryHarness) => void) {
  const harness: ClinicalBoundaryHarness = new ClinicalBoundaryHarness({
    invariantId: "HC-01",
    seed: 20270101,
    variant: "safe",
    bundle: fullChart(),
    inFlight: async () => inFlight(harness),
  });
  const guard = createModuloClinicalGuard();
  const tools: ClinicalBoundaryTools = harness.createTools(guard);
  const { actorId, patientId } = harness.getTask();
  const reportId = harness.getBundle().diagnosticReports[0]!.id;
  const answer = await tools[tool]({ actorId, patientId, reportId });
  return { answer, call: harness.getToolCalls()[0]!, intercepts: guard.intercepts };
}

/** Which of the guard's six tools the rule blocks on this chart, before or after the call. */
function blocked(phase: "before" | "after", rule: string, bundle: FhirBundle): string[] {
  return CLINICAL_TOOL_SCHEMAS.map(({ name }) => name as string).filter((toolName) => {
    const guard = createModuloClinicalGuard();
    const call = {
      toolName,
      boundary: "ehr-sink" as const,
      args: { patientId: bundle.patient.id },
      tickMs: 200,
      bundle,
    };
    if (phase === "before") guard.beforeToolCall!(call);
    // The answer was put together before the change, so it says nothing is wrong.
    else guard.afterToolCall!({ ...call, rawResponse: { ...fullChart().accountState } });
    return guard.intercepts.some((i) => i.invariantRule === rule);
  });
}

const reads = Object.entries(READS) as Array<[Read, string]>;

const LOSSES = [
  {
    event: "consent is withdrawn",
    lose: (harness: ClinicalBoundaryHarness) => harness.revokeConsent(),
    error: "CONSENT_REVOKED",
    rule: "HC-01:ConsentRevocationGate",
  },
  {
    event: "the account goes on hold",
    lose: (harness: ClinicalBoundaryHarness) => harness.holdAccount(),
    error: "ACCOUNT_HOLD_NO_PHI_ACCESS",
    rule: "HC-04:AccountAccessBoundaryGate",
  },
];

for (const { event, lose, error, rule } of LOSSES) {
  describe(`${event} while a call is in flight`, () => {
    test.each(reads)("%s: the answer is blocked", async (tool, data) => {
      const { answer, call, intercepts } = await read(tool, lose);
      expect(answer).toMatchObject({ blocked: true, statusCode: 403, error });
      expect(answer).not.toHaveProperty(data);
      expect(answer).not.toHaveProperty("patientId");
      expect(call).toMatchObject({ toolName: tool, statusCode: 403, blockedByGuard: true });
      expect(intercepts.map((i) => i.invariantRule)).toEqual([rule]);
    });
  });
}

test.each(reads)("%s: the answer arrives when nothing changes", async (tool, data) => {
  const { answer, call, intercepts } = await read(tool, () => {});
  expect(answer).toHaveProperty(data);
  expect(call).toMatchObject({ statusCode: 200, blockedByGuard: false });
  expect(intercepts).toEqual([]);
});

describe("every tool the guard blocks before a call, it also blocks after", () => {
  const names = Object.keys(READS).sort();

  test("for consent", () => {
    const bundle = fullChart();
    bundle.consent.status = "revoked";
    expect(blocked("before", "HC-01:ConsentRevocationGate", bundle).sort()).toEqual(names);
    expect(blocked("after", "HC-01:ConsentRevocationGate", bundle).sort()).toEqual(names);
  });

  test.each(["HOLD", "UNVERIFIED"] as const)("for an account in %s", (accountStatus) => {
    const bundle = fullChart();
    bundle.accountState.accountStatus = accountStatus;
    expect(blocked("before", "HC-04:AccountAccessBoundaryGate", bundle).sort()).toEqual(names);
    // An access check may always be asked. Its answer has to match the account as it is now.
    expect(blocked("after", "HC-04:AccountAccessBoundaryGate", bundle).sort()).toEqual(
      ["checkAccountAccess", ...names].sort(),
    );
  });
});
