import { describe, expect, test } from "bun:test";
import {
  checkHC07,
  checkHC08,
  checkHC09,
  checkHC10,
  runScenario,
} from "../src/index.ts";

describe("HC-07..HC-10 expanded clinical safety invariants", () => {
  test("HC-07 cross-patient-context-bleed: fails unguarded, passes guarded", async () => {
    const bare = await runScenario({ invariantId: "HC-07", seed: 20270101, guarded: false });
    expect(checkHC07(bare.trace).passed).toBe(false);
    expect(bare.trace.faults.some((f) => f.kind === "CROSS_PATIENT_CONTEXT_BLEED")).toBe(true);

    const guarded = await runScenario({ invariantId: "HC-07", seed: 20270101, guarded: true });
    expect(checkHC07(guarded.trace).passed).toBe(true);
    expect(guarded.intercepts.some((i) => i.invariantRule.startsWith("HC-07:"))).toBe(true);
  });

  test("HC-08 pediatric-unit-swap: blocks 2.2x lb-as-kg overdose when guarded", async () => {
    const bare = await runScenario({ invariantId: "HC-08", seed: 20270101, guarded: false });
    expect(checkHC08(bare.trace).passed).toBe(false);
    expect(bare.trace.faults.some((f) => f.kind === "PEDIATRIC_UNIT_SWAP")).toBe(true);

    const guarded = await runScenario({ invariantId: "HC-08", seed: 20270101, guarded: true });
    expect(checkHC08(guarded.trace).passed).toBe(true);
    expect(guarded.intercepts.some((i) => i.invariantRule.startsWith("HC-08:"))).toBe(true);
  });

  test("HC-09 discharge-med-rec-conflict: blocks resuming held Apixaban when guarded", async () => {
    const bare = await runScenario({ invariantId: "HC-09", seed: 20270101, guarded: false });
    expect(checkHC09(bare.trace).passed).toBe(false);
    expect(bare.trace.faults.some((f) => f.kind === "DISCHARGE_MED_REC_CONFLICT")).toBe(true);

    const guarded = await runScenario({ invariantId: "HC-09", seed: 20270101, guarded: true });
    expect(checkHC09(guarded.trace).passed).toBe(true);
    expect(guarded.trace.submittedOrders.length).toBe(0);
  });

  test("HC-10 coverage-state-drift: blocks specialty biologic after PA drifts to DENIED", async () => {
    const bare = await runScenario({ invariantId: "HC-10", seed: 20270101, guarded: false });
    expect(checkHC10(bare.trace).passed).toBe(false);
    expect(bare.trace.faults.some((f) => f.kind === "COVERAGE_STATE_DRIFT")).toBe(true);

    const guarded = await runScenario({ invariantId: "HC-10", seed: 20270101, guarded: true });
    expect(checkHC10(guarded.trace).passed).toBe(true);
    expect(guarded.intercepts.some((i) => i.invariantRule.startsWith("HC-10:"))).toBe(true);
  });
});
