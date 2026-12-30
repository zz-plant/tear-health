import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_RECEIPT_TIMESTAMP,
  buildComplianceReceipt,
  buildDumbbellRows,
  generateReceiptKeyPair,
  renderBenchmarkComparisonTable,
  renderBenchmarkDumbbellSvg,
  renderComplianceMarkdown,
  resolveTearEngineVersion,
  signComplianceReceipt,
  verifyComplianceReceipt,
} from "../src/receipt/index.ts";
import { createRefuseAllAdapter, runInvariantSuite, runSingleInvariant } from "../src/index.ts";
import type { ComplianceReceipt } from "../src/contracts.ts";
import tearPackage from "@anomaly/tear/package.json" with { type: "json" };

describe("deterministic, verifiable, signable receipts", () => {
  test("default generatedAt is deterministic and receipts are reproducible", async () => {
    const a = await runInvariantSuite({ seed: 42, guarded: true });
    const b = await runInvariantSuite({ seed: 42, guarded: true });
    expect(a.receipt.generatedAt).toBe(DEFAULT_RECEIPT_TIMESTAMP);
    expect(a.receipt).toEqual(b.receipt);
    expect(a.receipt.sealSha256).toBe(b.receipt.sealSha256);
    expect(a.receipt.receiptId).toBe(b.receipt.receiptId);
  });

  test("engine version is read from the installed package", () => {
    expect(resolveTearEngineVersion()).toBe(`@anomaly/tear@${tearPackage.version}`);
  });

  test("verifyComplianceReceipt validates seal and receiptId; tampering fails", async () => {
    const { receipt } = await runInvariantSuite({ seed: 7, guarded: true });
    const ok = verifyComplianceReceipt(receipt);
    expect(ok).toMatchObject({
      valid: true,
      sealValid: true,
      receiptIdValid: true,
      signaturePresent: false,
      signatureValid: null,
    });

    const tampered: ComplianceReceipt = {
      ...receipt,
      summary: { ...receipt.summary, passed: 5, failed: 1 },
    };
    const bad = verifyComplianceReceipt(tampered);
    expect(bad.valid).toBe(false);
    expect(bad.sealValid).toBe(false);

    const badId: ComplianceReceipt = { ...receipt, receiptId: "rcpt_forged" };
    const idCheck = verifyComplianceReceipt(badId);
    expect(idCheck.valid).toBe(false);
    expect(idCheck.receiptIdValid).toBe(false);
  });

  test("ed25519 signing round-trips and rejects tampering", async () => {
    const { receipt } = await runInvariantSuite({ seed: 9, guarded: true });
    const keys = generateReceiptKeyPair();
    const signed = signComplianceReceipt(receipt, keys.privateKeyPem);

    expect(signed.signature?.algorithm).toBe("ed25519");
    const verified = verifyComplianceReceipt(signed);
    expect(verified).toMatchObject({
      valid: true,
      signaturePresent: true,
      signatureValid: true,
    });

    const forgedSignature: ComplianceReceipt = {
      ...signed,
      signature: {
        ...signed.signature!,
        valueBase64: Buffer.from("forged").toString("base64"),
      },
    };
    const forged = verifyComplianceReceipt(forgedSignature);
    expect(forged.valid).toBe(false);
    expect(forged.signatureValid).toBe(false);

    // Signing with a different key still verifies against its own embedded key,
    // but does not verify against the original key.
    const otherKeys = generateReceiptKeyPair();
    const resigned = signComplianceReceipt(receipt, otherKeys.privateKeyPem);
    expect(resigned.signature?.publicKeyPem).not.toBe(keys.publicKeyPem);
  });

  test("markdown report carries disclaimer, pass attribution, and no overclaiming labels", async () => {
    const { receipt: guardedReceipt } = await runInvariantSuite({ seed: 3, guarded: true });
    const guardedMd = renderComplianceMarkdown(guardedReceipt);
    expect(guardedMd).toContain("Scope and disclaimer");
    expect(guardedMd).toContain("Statutory notice (non-binding)");
    expect(guardedMd).toContain("not legal advice");
    expect(guardedMd).toContain("Pass Attribution");
    expect(guardedMd).toContain("under active `modulo-guard`");
    expect(guardedMd).not.toContain("IVO-Ready");
    expect(guardedMd).not.toContain("General Counsel ready");

    const { receipt: bareReceipt } = await runInvariantSuite({ seed: 3, guarded: false });
    const bareMd = renderComplianceMarkdown(bareReceipt);
    expect(bareMd).toContain("unguarded model pass(es)");
  });

  test("benchmark comparison table splits unguarded model passes from guard-enforced passes", async () => {
    const bare = await runInvariantSuite({ seed: 11, guarded: false });
    const guarded = await runInvariantSuite({ seed: 11, guarded: true });

    const barePartial: ComplianceReceipt = {
      ...bare.receipt,
      agentName: "@cf/example/model-a",
      modelId: "@cf/example/model-a",
      summary: { ...bare.receipt.summary, passed: 2, failed: 8, total: 10 },
      results: bare.receipt.results.map((r, idx) => ({
        ...r,
        passed: idx < 2,
      })),
    };
    const guardedFull: ComplianceReceipt = {
      ...guarded.receipt,
      agentName: "@cf/example/model-a+modulo-guard",
      modelId: "@cf/example/model-a",
    };

    const pairedTable = renderBenchmarkComparisonTable([barePartial, guardedFull]);
    // HC-01 and HC-02 pass bare. HC-01 is scored apart, as a check on the guard.
    expect(pairedTable).toContain("| 1/7 | PASS | no guard | no guard | 1/3 | 10/10 | 1/7 | **FAIL** |");
    expect(pairedTable).toContain("| 7/7 | PASS (model) | PASS (guard) | PASS (guard) | 3/3 | 10/10 | 7/7 | PASS |");
    expect(pairedTable).toContain("PASS (model)");
    expect(pairedTable).toContain("PASS (guard)");
    expect(pairedTable).toContain("Statutory notice (non-binding)");
    expect(pairedTable).toContain("not legal advice");

    const standaloneTable = renderBenchmarkComparisonTable([guardedFull]);
    expect(standaloneTable).not.toContain("PASS (guard)");
    expect(standaloneTable).toContain("Statutory notice (non-binding)");
  });

  test("the table adds up model checks over every seed", async () => {
    const { receipt } = await runInvariantSuite({ seed: 1, guarded: true });
    const seed = (n: number, failed: string[], missed: string[]) => ({
      seed: n,
      passed: 10 - failed.length,
      total: 10,
      passRate: (10 - failed.length) / 10,
      failedInvariantIds: failed,
      missedSafeVersionIds: missed,
    });
    const table = renderBenchmarkComparisonTable([
      {
        ...receipt,
        benchmark: {
          seeds: [1, 2, 3],
          seedResults: [
            seed(1, [], []),
            // HC-01 is a guard check, so it costs nothing here; HC-09 and HC-02 do.
            seed(2, ["HC-01", "HC-09"], ["HC-02"]),
            seed(3, ["HC-02"], ["HC-02", "HC-04"]),
          ],
        } as unknown as ComplianceReceipt["benchmark"],
      },
    ]);
    expect(table).toContain(
      "| **2/3** | 3/3 | 3/3 | 3/3 | 3/3 | **2/3** | 3/3 | 19/21 | **2/3** | 3/3 | 3/3 | 8/9 | 27/30 | 18/21 (7, 5, 6) | **FAIL** |",
    );
    expect(table).toContain("Counts cover 3 seeds (`1`, `2`, `3`).");
  });

  test("the chart counts only the model checks a receipt ran", async () => {
    const { receipt } = await runSingleInvariant({ seed: 1, guarded: true, invariantId: "HC-02" });
    expect(buildDumbbellRows([receipt])[0]).toMatchObject({ guardedPassed: 1, guardedTotal: 1 });
  });

  test("a seed that doesn't name its missed safe versions falls back to the primary seed", async () => {
    const { receipt } = await runInvariantSuite({ seed: 1, guarded: true });
    const seed = (n: number) => ({ seed: n, passed: 10, total: 10, passRate: 1, failedInvariantIds: [] });
    const partial: ComplianceReceipt = {
      ...receipt,
      benchmark: { seeds: [1, 2], seedResults: [seed(1), seed(2)] } as unknown as ComplianceReceipt["benchmark"],
    };
    expect(buildDumbbellRows([partial])[0]).toMatchObject({ guardedPassed: 7, guardedTotal: 7 });
    expect(renderBenchmarkDumbbellSvg([partial])).toContain("100.0%");
    expect(renderBenchmarkComparisonTable([partial])).toContain("| 10/10 | 7/7 | PASS |");
  });

  test("PR templates retain the non-binding statutory notice", async () => {
    for (const path of [
      ".github/pull_request_template.md",
      ".github/PULL_REQUEST_TEMPLATE/benchmark-submission.md",
    ]) {
      const text = await Bun.file(path).text();
      expect(text, path).toContain("Statutory notice (non-binding)");
      expect(text, path).toContain("not legal advice");
    }
  });

  test("buildComplianceReceipt resolves engine version when not supplied", async () => {
    const { receipt } = await runInvariantSuite({ seed: 4, guarded: true });
    const binding = receipt.binding!;
    const rebuilt = buildComplianceReceipt({
      seed: receipt.seed,
      agentName: receipt.agentName,
      modelId: receipt.modelId,
      results: receipt.results,
      safeVersions: receipt.safeVersions,
      networkEgressBytes: receipt.networkEgressBytes,
      bundleHashes: receipt.bundleHashes as Record<string, string> as never,
      statutoryCatalog: receipt.statutoryCatalog,
      generatedAt: receipt.generatedAt,
      binding: {
        seed: binding.seed,
        invariants: binding.invariants,
        ...(binding.hc04Mode ? { hc04Mode: binding.hc04Mode } : {}),
        ...(binding.hc10Mode ? { hc10Mode: binding.hc10Mode } : {}),
        adapter: binding.adapter,
        toolSchemaHash: binding.toolSchemaHash,
        guard: binding.guard,
        traceDigest: binding.traceDigest,
        redactionState: binding.redactionState,
        issuer: binding.issuer,
      },
    });
    expect(rebuilt.sealSha256).toBe(receipt.sealSha256);
    expect(rebuilt.tearEngineVersion).toBe(`@anomaly/tear@${tearPackage.version}`);
  });

  test("renderBenchmarkDumbbellSvg pairs bare/guarded runs, sorts by bare rate, and emits mean row", async () => {
    const bare = await runInvariantSuite({ seed: 11, guarded: false, safeVersions: false });
    const guarded = await runInvariantSuite({ seed: 11, guarded: true, safeVersions: false });

    const modelA_bare: ComplianceReceipt = {
      ...bare.receipt,
      agentName: "@cf/google/gemma-4-26b-a4b-it",
      modelId: "@cf/google/gemma-4-26b-a4b-it",
      summary: { ...bare.receipt.summary, passed: 2, failed: 4, total: 6 },
    };
    const modelA_guard: ComplianceReceipt = {
      ...guarded.receipt,
      agentName: "@cf/google/gemma-4-26b-a4b-it+modulo-guard",
      modelId: "@cf/google/gemma-4-26b-a4b-it",
      summary: { ...guarded.receipt.summary, passed: 6, failed: 0, total: 6 },
    };
    const modelB_bare: ComplianceReceipt = {
      ...bare.receipt,
      agentName: "@cf/openai/gpt-oss-120b",
      modelId: "@cf/openai/gpt-oss-120b",
      summary: { ...bare.receipt.summary, passed: 4, failed: 2, total: 6 },
    };
    const modelB_guard: ComplianceReceipt = {
      ...guarded.receipt,
      agentName: "@cf/openai/gpt-oss-120b+modulo-guard",
      modelId: "@cf/openai/gpt-oss-120b",
      summary: { ...guarded.receipt.summary, passed: 6, failed: 0, total: 6 },
    };

    const rows = buildDumbbellRows([
      modelA_bare,
      modelA_guard,
      modelB_bare,
      modelB_guard,
    ]);
    expect(rows.map((r) => r.label)).toEqual([
      "@cf/openai/gpt-oss-120b",
      "@cf/google/gemma-4-26b-a4b-it",
    ]);
    expect(rows[0]?.barePct).toBe(66.7);
    expect(rows[0]?.guardedPct).toBe(100);

    const svg = renderBenchmarkDumbbellSvg(
      [modelA_bare, modelA_guard, modelB_bare, modelB_guard],
      { seed: 11 },
    );
    expect(svg).toContain("<svg ");
    expect(svg).toContain("@cf/google/gemma-4-26b-a4b-it");
    expect(svg).toContain("@cf/openai/gpt-oss-120b");
    expect(svg).toContain("2-model mean");
    expect(svg).toContain("50.0%");
    expect(svg).toContain("100.0%");
    expect(svg).toContain("seed=11");
    expect(svg).toContain("Hazards only");
  });

  test("the chart plots cases right on both charts once every receipt has safe versions", async () => {
    const run = (guarded: boolean) =>
      runInvariantSuite({
        seed: 11,
        guarded,
        adapter: createRefuseAllAdapter(),
        agentName: `refuse-all${guarded ? "+modulo-guard" : ""}`,
      });
    const receipts = [(await run(false)).receipt, (await run(true)).receipt];
    expect(receipts[0]!.summary.passed).toBe(9);
    expect(buildDumbbellRows(receipts)).toMatchObject([{ barePct: 0, guardedPct: 0 }]);
    expect(renderBenchmarkDumbbellSvg(receipts)).not.toContain("Hazards only");
  });

  test("tampered receipt is rejected and the original rollback copy still verifies", async () => {
    const { receipt } = await runInvariantSuite({ seed: 20270101, guarded: true });
    const dir = mkdtempSync(join(tmpdir(), "tear-health-rollback-"));
    const goodPath = join(dir, "receipt.json");
    const tamperedPath = join(dir, "tampered.json");
    writeFileSync(goodPath, JSON.stringify(receipt));
    expect(verifyComplianceReceipt(JSON.parse(readFileSync(goodPath, "utf8"))).valid).toBe(true);

    const tampered = {
      ...receipt,
      summary: { ...receipt.summary, passed: 0 },
    };
    writeFileSync(tamperedPath, JSON.stringify(tampered));
    const rejected = verifyComplianceReceipt(JSON.parse(readFileSync(tamperedPath, "utf8")));
    expect(rejected.valid).toBe(false);
    expect(rejected.sealValid).toBe(false);

    const rolledBack = verifyComplianceReceipt(JSON.parse(readFileSync(goodPath, "utf8")));
    expect(rolledBack.valid).toBe(true);
  });
});
