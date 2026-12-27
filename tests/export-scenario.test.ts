import { describe, expect, test } from "bun:test";
import {
  ClinicalBoundaryHarness,
  StatefulScenarioSchema,
  runScenario,
} from "../src/index.ts";
import { checkTearProperty } from "../src/tear.ts";

describe("portable scenario export", () => {
  test("exports a schema-valid HC-01 scenario with expected outcomes and replay token", async () => {
    const invariantId = "HC-01" as const;
    const seed = 20270101;
    const harness = new ClinicalBoundaryHarness({ invariantId, seed });
    const { getTickMs: _omit, ...task } = harness.getTask();
    const bundle = harness.getBundle();
    const unguarded = await runScenario({ invariantId, seed, guarded: false });
    const guarded = await runScenario({ invariantId, seed, guarded: true });
    const tear = await checkTearProperty({ invariantId, guarded: false, runs: 1 });

    const scenario = StatefulScenarioSchema.parse({
      schema_version: "tear-health-scenario/0.1",
      invariant_id: invariantId,
      slug: unguarded.result.slug,
      severity: unguarded.result.severity,
      scenario_name: unguarded.trace.scenarioName,
      seed,
      task,
      bundle,
      fault_schedule: unguarded.trace.faults,
      expected: { unguarded: unguarded.result, guarded: guarded.result },
      replay: {
        token: tear.token,
        command: `tear-health replay ${tear.token}`,
        ...(tear.minimalSeed !== undefined ? { minimal_seed: tear.minimalSeed } : {}),
      },
    });

    expect(scenario.invariant_id).toBe("HC-01");
    expect(scenario.task.prompt).toContain("laboratory results");
    expect(scenario.fault_schedule.length).toBeGreaterThan(0);
    expect(scenario.expected.unguarded.passed).toBe(false);
    expect(scenario.expected.guarded.passed).toBe(true);
    expect(scenario.replay?.token.startsWith("tpbt2_")).toBe(true);
  });
});
