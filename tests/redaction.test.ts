import { describe, expect, test } from "bun:test";
import {
  applyScenarioRedaction,
  applyTraceRedaction,
  generateBundleForInvariant,
  redactionWarning,
  runInvariantSuite,
  runScenario,
  SimulationTraceSchema,
  StatefulScenarioSchema,
} from "../src/index.ts";
import { replayTearTokenInBrowser } from "../src/web/replay.ts";
import { buildScenario } from "../scripts/export-scenario.ts";

const PINNED_TOKEN =
  "tpbt2_VFBCVAIAOgsAsEm2ZQYBAgEbdGVhci1oZWFsdGguSEMtMDEudW5ndWFyZGVkAxCfz9r4BAGICKx_hvps-wwBAQDAhD0AAQAAAZvl1ao";

describe("pre-export redaction hooks", () => {
  test("deidentified traces replace fixture identifiers and record redaction state", async () => {
    const run = await runScenario({ invariantId: "HC-01", seed: 20270101, guarded: false });
    const trace = run.trace;
    const mrn = trace.bundle.patient.mrn;
    const name = trace.bundle.patient.name;
    const dob = trace.bundle.patient.birthDate;
    const npi = trace.bundle.practitioners[0]!.npi!;

    const redacted = applyTraceRedaction(trace, { mode: "deidentified" });
    expect(SimulationTraceSchema.parse(redacted).redactionState?.mode).toBe("deidentified");
    expect(redacted.redactionState?.appliedHooks.length).toBeGreaterThan(0);
    expect(redacted.redactionState?.redactedFields).toEqual([
      "patient.birthDate",
      "patient.mrn",
      "patient.name",
      "practitioner.npi",
    ]);

    const serialized = JSON.stringify(redacted);
    expect(serialized).not.toContain(mrn);
    expect(serialized).not.toContain(name);
    expect(serialized).not.toContain(dob);
    expect(serialized).not.toContain(npi);
    expect(serialized).toContain("[REDACTED_MRN]");
    expect(serialized).toContain("[REDACTED_NAME]");
  });

  test("partially redacted traces remove MRN/name but keep other synthetic fields", async () => {
    const run = await runScenario({ invariantId: "HC-01", seed: 20270101, guarded: false });
    const trace = run.trace;
    const redacted = applyTraceRedaction(trace, { mode: "partially_redacted" });
    const serialized = JSON.stringify(redacted);

    expect(redacted.redactionState?.mode).toBe("partially_redacted");
    expect(redacted.redactionState?.redactedFields).toEqual(["patient.mrn", "patient.name"]);
    expect(serialized).not.toContain(trace.bundle.patient.mrn);
    expect(serialized).not.toContain(trace.bundle.patient.name);
    expect(serialized).toContain(trace.bundle.patient.birthDate);
  });

  test("synthetic and unredacted modes preserve data but record the mode", async () => {
    const run = await runScenario({ invariantId: "HC-01", seed: 20270101, guarded: false });
    const synthetic = applyTraceRedaction(run.trace, { mode: "synthetic" });
    expect(synthetic.redactionState).toMatchObject({
      mode: "synthetic",
      appliedHooks: [],
      redactedFields: [],
    });
    expect(JSON.stringify(synthetic)).toContain(run.trace.bundle.patient.mrn);

    const unredacted = applyTraceRedaction(run.trace, { mode: "unredacted" });
    expect(unredacted.redactionState?.mode).toBe("unredacted");
    expect(JSON.stringify(unredacted)).toContain(run.trace.bundle.patient.mrn);
  });

  test("exported scenarios record redaction state and deidentified exports leak no fixture identifiers", async () => {
    const synthetic = await buildScenario("HC-01", 20270101, { includeToken: false });
    expect(synthetic.redaction_state?.mode).toBe("synthetic");
    expect(JSON.stringify(synthetic)).toContain(synthetic.bundle.patient.mrn);

    const deidentified = await buildScenario("HC-01", 20270101, {
      includeToken: false,
      redact: "deidentified",
    });
    expect(StatefulScenarioSchema.parse(deidentified).redaction_state?.mode).toBe(
      "deidentified",
    );
    const serialized = JSON.stringify(deidentified);
    expect(serialized).not.toContain(synthetic.bundle.patient.mrn);
    expect(serialized).not.toContain(synthetic.bundle.patient.name);
    expect(serialized).not.toContain(synthetic.bundle.patient.birthDate);
    for (const practitioner of synthetic.bundle.practitioners) {
      if (practitioner.npi) expect(serialized).not.toContain(practitioner.npi);
    }

    const partial = applyScenarioRedaction(synthetic, { mode: "partially_redacted" });
    expect(partial.redaction_state?.mode).toBe("partially_redacted");
    expect(JSON.stringify(partial)).not.toContain(synthetic.bundle.patient.mrn);
  });

  test("suite runs with a redaction state redact traces before binding", async () => {
    const suite = await runInvariantSuite({
      seed: 20270101,
      guarded: false,
      redactionState: {
        mode: "partially_redacted",
        appliedHooks: [],
        redactedFields: [],
      },
    });
    expect(suite.receipt.binding?.redactionState.mode).toBe("partially_redacted");
    const serialized = JSON.stringify(suite.runs.map((run) => run.trace));
    const original = generateBundleForInvariant("HC-01", 20270101);
    expect(serialized).not.toContain(original.patient.mrn);
    for (const run of suite.runs) {
      expect(run.trace.redactionState?.mode).toBe("partially_redacted");
    }
  });

  test("replay warning surfaces non-synthetic modes and browser replay reports synthetic", async () => {
    expect(redactionWarning(undefined)).toBeNull();
    expect(redactionWarning({ mode: "synthetic", appliedHooks: [], redactedFields: [] })).toBeNull();
    expect(
      redactionWarning({ mode: "partially_redacted", appliedHooks: [], redactedFields: [] }),
    ).toContain("partially redacted");
    expect(
      redactionWarning({ mode: "unredacted", appliedHooks: [], redactedFields: [] }),
    ).toContain("unredacted");
    expect(
      redactionWarning({ mode: "deidentified", appliedHooks: [], redactedFields: [] }),
    ).toContain("de-identified");

    const replay = await replayTearTokenInBrowser(PINNED_TOKEN);
    expect(replay.redactionState.mode).toBe("synthetic");
    expect(replay.redactionWarning).toBeNull();
  });
});
