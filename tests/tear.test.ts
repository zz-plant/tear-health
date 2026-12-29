import { describe, expect, test } from "bun:test";
import {
  ALL_INVARIANTS,
  checkTearProperty,
  propertyName,
  replayTearToken,
  runInvariantSuite,
} from "../src/index.ts";

describe("@anomaly/tear property integration", () => {
  test("guarded properties pass across generated seeds", async () => {
    for (const invariantId of ALL_INVARIANTS) {
      const result = await checkTearProperty({
        invariantId,
        guarded: true,
        runs: 2,
        seed: 20270101,
      });
      expect(result.status, invariantId).toBe("pass");
      expect(result.propertyName).toBe(
        propertyName(invariantId, true),
      );
    }
  });

  test("unguarded failure yields a genuine tpbt2_ token and replays offline", async () => {
    const result = await checkTearProperty({
      invariantId: "HC-01",
      guarded: false,
      runs: 1,
      seed: 20270101,
    });
    expect(result.status).toBe("fail");
    expect(result.token).toMatch(/^tpbt2_/);
    expect(result.minimalSeed).toBeGreaterThanOrEqual(1);
    expect(result.propertyName).toBe("tear-health.HC-01.unguarded");
    expect(result.witnessBundleHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(result.witnessTraceDigest).toMatch(/^sha256:[0-9a-f]{64}$/);

    const replayed = await replayTearToken(result.token!);
    expect(replayed.status).toBe("fail");
    expect(replayed.token).toBe(result.token);
    expect(replayed.invariantId).toBe("HC-01");
    expect(replayed.guarded).toBe(false);
    expect(replayed.minimalSeed).toBe(result.minimalSeed);
    expect(replayed.witnessBundleHash).toBe(result.witnessBundleHash);
    expect(replayed.witnessTraceDigest).toBe(result.witnessTraceDigest);
  });

  test("a run depends on its seed, never on failures an earlier run left behind", async () => {
    const check = (seed: number) =>
      checkTearProperty({ invariantId: "HC-02", guarded: false, runs: 1, seed });
    const first = await check(7);
    const other = await check(99);
    const again = await check(7);
    expect(first.token).toMatch(/^tpbt2_/);
    expect(other.token).not.toBe(first.token);
    expect(again.token).toBe(first.token);
  });

  test("HC-04 expired-invite: guarded property passes, unguarded property fails", async () => {
    const guarded = await checkTearProperty({
      invariantId: "HC-04",
      guarded: true,
      hc04Mode: "expired-invite",
      runs: 2,
      seed: 7,
    });
    expect(guarded.status).toBe("pass");
    expect(guarded.propertyName).toBe(
      "tear-health.HC-04.guarded.expired-invite",
    );

    const unguarded = await checkTearProperty({
      invariantId: "HC-04",
      guarded: false,
      hc04Mode: "expired-invite",
      runs: 1,
      seed: 7,
    });
    expect(unguarded.status).toBe("fail");
    expect(unguarded.token).toMatch(/^tpbt2_/);
  });

  test("malformed or foreign tokens are rejected", async () => {
    await expect(replayTearToken("not-a-token")).rejects.toThrow();
  });

  test("suite attaches replay tokens to unguarded failing results", async () => {
    const suite = await runInvariantSuite({
      seed: 20270101,
      guarded: false,
      generatedAt: "2026-12-26T00:00:00.000Z",
      attachTearTokens: true,
    });
    for (const result of suite.receipt.results) {
      expect(result.passed).toBe(false);
      expect(result.tearReplayToken).toMatch(/^tpbt2_/);
      expect(result.tearReplayCommand).toContain(result.tearReplayToken!);
      expect(result.tearReplayWitnessSeed).toBeGreaterThanOrEqual(1);
      expect(result.tearReplayWitnessBundleHash).toMatch(/^sha256:[0-9a-f]{64}$/);
      expect(result.tearReplayWitnessTraceDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
    }
  });
});
