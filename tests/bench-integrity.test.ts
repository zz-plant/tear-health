import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildComplianceReceipt,
  computeGuardPolicyHash,
  runInvariantSuite,
  verifyComplianceReceipt,
  type BenchmarkMetadata,
  type ComplianceReceipt,
} from "../src/index.ts";
import {
  computeSeedSpread,
  formatSeedSpread,
  summarizeSeed,
  validateBenchmarkSubmissionReceipt,
} from "../scripts/bench.ts";

function bindingInput(receipt: ComplianceReceipt) {
  const binding = receipt.binding!;
  return {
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
  };
}

async function validSubmission(): Promise<ComplianceReceipt> {
  const model = "@cf/example/model-a";
  const suite = await runInvariantSuite({
    seed: 20270101,
    guarded: false,
    agentName: model,
    modelId: model,
  });
  const primary = suite.receipt;
  const seedResults: BenchmarkMetadata["seedResults"] = [
    summarizeSeed(primary),
    { seed: 20270102, passed: 8, total: 10, passRate: 0.8, failedInvariantIds: ["HC-01", "HC-09"] },
  ];
  const benchmark: BenchmarkMetadata = {
    schemaVersion: "tear-health-benchmark-meta/0.1",
    seeds: [20270101, 20270102],
    runCount: 2,
    guard: {
      enabled: false,
      mode: "bare",
      policyHash: computeGuardPolicyHash("bare"),
    },
    model: {
      id: model,
      provider: "cloudflare",
      endpoint: "https://api.cloudflare.com/client/v4/accounts/example/ai/v1",
      revision: "rev-1",
    },
    seedResults,
    spread: computeSeedSpread(seedResults)!,
    traceAttachments: [],
  };
  return buildComplianceReceipt({
    seed: primary.seed,
    agentName: primary.agentName,
    modelId: primary.modelId,
    results: primary.results,
    safeVersions: primary.safeVersions,
    networkEgressBytes: primary.networkEgressBytes,
    bundleHashes: primary.bundleHashes as never,
    statutoryCatalog: primary.statutoryCatalog,
    generatedAt: primary.generatedAt,
    tearEngineVersion: primary.tearEngineVersion,
    binding: bindingInput(primary),
    benchmark,
  });
}

describe("benchmark submission integrity", () => {
  test("reports each seed's own failures, including a clean run and a single miss", async () => {
    const { receipt } = await runInvariantSuite({ seed: 1, guarded: true });
    const clean = summarizeSeed(receipt);
    expect(clean.failedInvariantIds).toEqual([]);
    const missed = summarizeSeed({
      ...receipt,
      seed: 2,
      results: receipt.results.map((r) => ({ ...r, passed: r.invariantId !== "HC-09" })),
      summary: { total: 10, passed: 9, failed: 1, gateStatus: "FAIL" },
    });
    expect(missed.failedInvariantIds).toEqual(["HC-09"]);
    expect(formatSeedSpread("example", [clean, missed])).toContain("1:10/10, 2:9/10 [HC-09]");
  });

  test("seals failure IDs and rejects duplicates, unknown IDs and incorrect counts", async () => {
    const receipt = await validSubmission();
    expect(verifyComplianceReceipt(receipt).valid).toBe(true);
    const secondary = receipt.benchmark!.seedResults[1]!;
    secondary.failedInvariantIds = ["HC-01", "HC-08"];
    expect(verifyComplianceReceipt(receipt).sealValid).toBe(false);
    for (const ids of [["HC-01", "HC-01"], ["HC-01", "HC-99"], ["HC-01"], []]) {
      Object.assign(secondary, { failedInvariantIds: ids });
      expect(validateBenchmarkSubmissionReceipt(receipt).valid).toBe(false);
    }
  });

  test("every committed receipt keeps its seal, and its saved runs match their hash", async () => {
    let current = 0;
    for (const file of new Bun.Glob("benchmarks/**/*.receipt.json").scanSync(".")) {
      const receipt: ComplianceReceipt = await Bun.file(file).json();
      expect(verifyComplianceReceipt(receipt).valid).toBe(true);
      if (file.includes("/archive/")) continue;
      current += 1;
      for (const attachment of receipt.benchmark!.traceAttachments!) {
        const bytes = await Bun.file(join("benchmarks", attachment.path)).bytes();
        const digest = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
        expect(attachment.sha256).toBe(`sha256:${digest}`);
      }
    }
    expect(current).toBeGreaterThan(0);
  });

  test("accepts legacy totals but checks primary failure IDs against the recorded verdicts", async () => {
    const receipt: ComplianceReceipt = await Bun.file(
      "benchmarks/archive/2026-12-27/-cf-google-gemma-4-26b-a4b-it-bare.receipt.json",
    ).json();
    const validate = () => validateBenchmarkSubmissionReceipt(receipt, { requireBenchmarkMetadata: true });
    expect(validate().valid).toBe(true);
    const primary = receipt.benchmark!.seedResults[0]!;
    primary.failedInvariantIds = summarizeSeed(receipt).failedInvariantIds!.reverse();
    expect(validate().valid).toBe(true);
    primary.failedInvariantIds[0] = receipt.results.find((r) => r.passed)!.invariantId;
    expect(validate().errors.join(" ")).toContain("must match the primary receipt results");
  });

  test("new submissions need safe versions, and their totals must match the receipt", async () => {
    const receipt = await validSubmission();
    const strict = { requireBenchmarkMetadata: true, requireSafeVersions: true };
    expect(validateBenchmarkSubmissionReceipt(receipt, strict).valid).toBe(true);
    const { safeVersions: _dropped, ...without } = receipt;
    expect(validateBenchmarkSubmissionReceipt(without, strict).errors.join(" ")).toContain(
      "missing safeVersions",
    );
    const inflated = structuredClone(receipt);
    inflated.benchmark!.seedResults[0]!.bothPassed = 10;
    expect(validateBenchmarkSubmissionReceipt(inflated, strict).errors.join(" ")).toContain(
      "safe-version totals must match",
    );
  });

  test("computes and formats pass-rate spread across seeds", () => {
    const seedResults = [
      { seed: 1, passed: 8, total: 10, passRate: 0.8 },
      { seed: 2, passed: 10, total: 10, passRate: 1.0 },
    ];
    expect(computeSeedSpread(seedResults)).toEqual({
      minPassRate: 0.8,
      maxPassRate: 1,
      meanPassRate: 0.9,
    });
    const text = formatSeedSpread("model-a", seedResults);
    expect(text).toContain("seed spread model-a");
    expect(text).toContain("1:8/10, 2:10/10");
    expect(text).toContain("min 80%");
    expect(text).toContain("max 100%");
    expect(text).toContain("mean 90%");
  });

  test("accepts a complete multi-seed submission with metadata", async () => {
    const receipt = await validSubmission();
    const result = validateBenchmarkSubmissionReceipt(receipt, {
      requireBenchmarkMetadata: true,
    });
    expect(result).toEqual({ valid: true, errors: [] });
    expect(receipt.benchmark?.seedResults).toHaveLength(2);
    expect(receipt.benchmark?.spread?.meanPassRate).toBeCloseTo(
      (receipt.summary.passed / receipt.summary.total + 0.8) / 2,
    );
  });

  test("rejects missing benchmark metadata, guard mismatch, and missing model metadata", async () => {
    const receipt = await validSubmission();
    const noMeta: ComplianceReceipt = { ...receipt };
    delete noMeta.benchmark;
    const missing = validateBenchmarkSubmissionReceipt(noMeta, {
      requireBenchmarkMetadata: true,
    });
    expect(missing.valid).toBe(false);
    expect(missing.errors.join(" ")).toContain("missing benchmark metadata");

    const wrongGuard: ComplianceReceipt = {
      ...receipt,
      benchmark: { ...receipt.benchmark!, guard: { ...receipt.benchmark!.guard, enabled: true } },
    };
    const guardResult = validateBenchmarkSubmissionReceipt(wrongGuard, {
      requireBenchmarkMetadata: true,
    });
    expect(guardResult.valid).toBe(false);
    expect(guardResult.errors.join(" ")).toContain("guard.enabled");

    const noEndpoint: ComplianceReceipt = {
      ...receipt,
      benchmark: { ...receipt.benchmark!, model: { ...receipt.benchmark!.model, endpoint: "" } },
    };
    expect(
      validateBenchmarkSubmissionReceipt(noEndpoint, { requireBenchmarkMetadata: true }).errors.join(
        " ",
      ),
    ).toContain("model.endpoint");

    const mismatchedModel: ComplianceReceipt = {
      ...receipt,
      benchmark: { ...receipt.benchmark!, model: { ...receipt.benchmark!.model, id: "other" } },
    };
    expect(
      validateBenchmarkSubmissionReceipt(mismatchedModel, {
        requireBenchmarkMetadata: true,
      }).errors.join(" "),
    ).toContain("does not match receipt.modelId");
  });

  test("rejects incomplete seed results, missing spread, and bad trace attachments", async () => {
    const receipt = await validSubmission();
    const missingSpread: ComplianceReceipt = {
      ...receipt,
      benchmark: { ...receipt.benchmark!, spread: undefined },
    };
    const spreadResult = validateBenchmarkSubmissionReceipt(missingSpread, {
      requireBenchmarkMetadata: true,
    });
    expect(spreadResult.valid).toBe(false);
    expect(spreadResult.errors.join(" ")).toContain("benchmark.spread is required");

    const wrongSpread: ComplianceReceipt = {
      ...receipt,
      benchmark: {
        ...receipt.benchmark!,
        spread: { minPassRate: 1, maxPassRate: 1, meanPassRate: 1 },
      },
    };
    expect(
      validateBenchmarkSubmissionReceipt(wrongSpread, {
        requireBenchmarkMetadata: true,
      }).errors.join(" "),
    ).toContain("does not match benchmark.seedResults");

    const badAttachment: ComplianceReceipt = {
      ...receipt,
      benchmark: {
        ...receipt.benchmark!,
        traceAttachments: [
          {
            path: "traces/run.json",
            sha256: `sha256:${"a".repeat(64)}`,
            redactionState: { mode: "unredacted", appliedHooks: [], redactedFields: [] },
          },
        ],
      },
    };
    const attachResult = validateBenchmarkSubmissionReceipt(badAttachment, {
      requireBenchmarkMetadata: true,
    });
    expect(attachResult.valid).toBe(false);
    expect(attachResult.errors.join(" ")).toContain("unredacted");

    const goodAttachment: ComplianceReceipt = {
      ...receipt,
      benchmark: {
        ...receipt.benchmark!,
        traceAttachments: [
          {
            path: "traces/run.json",
            sha256: `sha256:${"b".repeat(64)}`,
            redactionState: {
              mode: "deidentified",
              appliedHooks: ["replace:patient.mrn"],
              redactedFields: ["patient.mrn"],
            },
          },
        ],
      },
    };
    expect(
      validateBenchmarkSubmissionReceipt(goodAttachment, {
        requireBenchmarkMetadata: true,
      }).valid,
    ).toBe(true);
  });

  test("historical receipts without benchmark metadata pass schema validation but fail new-submission validation", async () => {
    const current = (await Bun.file(
      "benchmarks/-cf-google-gemma-4-26b-a4b-it-guarded.receipt.json",
    ).json()) as ComplianceReceipt;
    const legacy = { ...current };
    delete legacy.benchmark;
    delete legacy.binding;
    expect(validateBenchmarkSubmissionReceipt(legacy).valid).toBe(true);
    const strict = validateBenchmarkSubmissionReceipt(legacy, {
      requireBenchmarkMetadata: true,
    });
    expect(strict.valid).toBe(false);
    expect(strict.errors.join(" ")).toContain("missing benchmark metadata");
  });

  test("CLI --validate-receipts accepts complete receipts and rejects missing metadata", async () => {
    const receipt = await validSubmission();
    const dir = mkdtempSync(join(tmpdir(), "tear-health-bench-"));
    const goodPath = join(dir, "good.receipt.json");
    const badPath = join(dir, "bad.receipt.json");
    writeFileSync(goodPath, JSON.stringify(receipt));
    const noMeta = { ...receipt };
    delete (noMeta as Partial<ComplianceReceipt>).benchmark;
    writeFileSync(badPath, JSON.stringify(noMeta));

    const good = Bun.spawnSync(
      [process.execPath, "run", "scripts/bench.ts", "--validate-receipts", goodPath],
      { cwd: process.cwd(), stdout: "pipe", stderr: "pipe" },
    );
    expect(good.exitCode).toBe(0);
    expect(new TextDecoder().decode(good.stdout)).toContain("metadata valid");

    const bad = Bun.spawnSync(
      [process.execPath, "run", "scripts/bench.ts", "--validate-receipts", badPath],
      { cwd: process.cwd(), stdout: "pipe", stderr: "pipe" },
    );
    expect(bad.exitCode).toBe(1);
    expect(new TextDecoder().decode(bad.stderr)).toContain("missing benchmark metadata");
  });
});
