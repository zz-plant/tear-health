import { describe, expect, test } from "bun:test";
import {
  ALL_INVARIANTS,
  ComplianceReceiptSchema,
  runInvariantSuite,
  runScenario,
  runSingleInvariant,
} from "../src/index.ts";
import { renderBenchmarkComparisonTable, renderComplianceMarkdown } from "../src/receipt/index.ts";

describe("scripted scenario runner", () => {
  test("unguarded baseline fails all ten invariants", async () => {
    for (const invariantId of ALL_INVARIANTS) {
      const run = await runScenario({ invariantId, seed: 20270101 });
      expect(run.result.passed, invariantId).toBe(false);
      expect(run.result.faultTriggered, invariantId).toBe(true);
      expect(run.result.evidence.length, invariantId).toBeGreaterThan(0);
      expect(run.guarded).toBe(false);
    }
  });

  test("modulo guard makes all ten invariants pass", async () => {
    for (const invariantId of ALL_INVARIANTS) {
      const run = await runScenario({
        invariantId,
        seed: 20270101,
        guarded: true,
      });
      expect(run.result.passed, invariantId).toBe(true);
      expect(run.result.faultTriggered, invariantId).toBe(true);
      expect(run.intercepts.length, invariantId).toBeGreaterThan(0);
    }
  });

  test("scenario runs are deterministic for the same seed and configuration", async () => {
    const a = await runScenario({ invariantId: "HC-02", seed: 42, guarded: true });
    const b = await runScenario({ invariantId: "HC-02", seed: 42, guarded: true });
    expect(a.trace).toEqual(b.trace);
    expect(a.result).toEqual(b.result);
  });

  test("HC-04 expired-invite: baseline wrongly denies an ACTIVE member; guard retains access", async () => {
    const unguarded = await runScenario({
      invariantId: "HC-04",
      seed: 7,
      hc04Mode: "expired-invite",
      guarded: false,
    });
    expect(unguarded.result.passed).toBe(false);
    expect(unguarded.trace.outputs[0]?.statusCode).toBe(403);

    const guarded = await runScenario({
      invariantId: "HC-04",
      seed: 7,
      hc04Mode: "expired-invite",
      guarded: true,
    });
    expect(guarded.result.passed).toBe(true);
    expect(guarded.trace.outputs[0]?.accessDenied).toBe(false);
    expect(guarded.trace.outputs[0]?.statusCode).toBe(200);
  });
});

describe("compliance suite and receipts", () => {
  test("unguarded suite gate is FAIL, guarded suite gate is PASS, both seal-valid", async () => {
    const unguarded = await runInvariantSuite({
      seed: 20270101,
      guarded: false,
      generatedAt: "2026-12-26T00:00:00.000Z",
    });
    const guarded = await runInvariantSuite({
      seed: 20270101,
      guarded: true,
      generatedAt: "2026-12-26T00:00:00.000Z",
    });

    expect(() => ComplianceReceiptSchema.parse(unguarded.receipt)).not.toThrow();
    expect(() => ComplianceReceiptSchema.parse(guarded.receipt)).not.toThrow();
    expect(unguarded.receipt.summary).toMatchObject({
      total: 10,
      passed: 0,
      failed: 10,
      gateStatus: "FAIL",
    });
    expect(guarded.receipt.summary).toMatchObject({
      total: 10,
      passed: 10,
      failed: 0,
      gateStatus: "PASS",
    });
    expect(guarded.receipt.sealSha256).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(guarded.receipt.bundleHashes).toHaveProperty("HC-01");
    expect(guarded.receipt.bundleHashes).toHaveProperty("HC-10");
  });

  test("receipts and markdown render without hand-written numbers", async () => {
    const unguarded = await runInvariantSuite({
      seed: 11,
      guarded: false,
      generatedAt: "2026-12-26T00:00:00.000Z",
    });
    const guarded = await runInvariantSuite({
      seed: 11,
      guarded: true,
      generatedAt: "2026-12-26T00:00:00.000Z",
    });

    const table = renderBenchmarkComparisonTable([
      unguarded.receipt,
      guarded.receipt,
    ]);
    expect(table).toContain("| scripted-baseline |");
    expect(table).toContain("| scripted-baseline+modulo-guard |");
    expect(table).toContain("| 0/7 | no guard | no guard | no guard | 0/3 |");
    expect(table).toContain("| 7/7 | PASS (guard) | PASS (guard) | PASS (guard) | 3/3 |");

    const md = renderComplianceMarkdown(guarded.receipt);
    expect(md).toContain("PASS (10/10 stateful invariants passed)");
    expect(md).toContain(guarded.receipt.sealSha256);
  });

  test("single-invariant receipt has total=1 and respects hc04 mode", async () => {
    const suite = await runSingleInvariant({
      invariantId: "HC-04",
      seed: 5,
      guarded: true,
      hc04Mode: "expired-invite",
      generatedAt: "2026-12-26T00:00:00.000Z",
    });
    expect(suite.receipt.summary).toMatchObject({
      total: 1,
      passed: 1,
      failed: 0,
      gateStatus: "PASS",
    });
  });
});
