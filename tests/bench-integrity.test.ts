import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildComplianceReceipt,
  computeGuardPolicyHash,
  runInvariantSuite,
  type BenchmarkMetadata,
  type ComplianceReceipt,
} from "../src/index.ts";
import {
  computeSeedSpread,
  formatSeedSpread,
  validateBenchmarkSubmissionReceipt,
} from "../scripts/bench.ts";

function bindingInput(receipt: ComplianceReceipt) {
  const binding = receipt.binding!;
  return {
    seed: binding.seed,
    invariants: binding.invariants,
    ...(binding.hc04Mode ? { hc04Mode: binding.hc04Mode } : {}),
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
  const seedResults = [
    {
      seed: 20270101,
      passed: primary.summary.passed,
      total: primary.summary.total,
      passRate: primary.summary.passed / primary.summary.total,
    },
    { seed: 20270102, passed: 8, total: 10, passRate: 0.8 },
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
    bundleHashes: primary.bundleHashes as never,
    statutoryCatalog: primary.statutoryCatalog,
    generatedAt: primary.generatedAt,
    tearEngineVersion: primary.tearEngineVersion,
    binding: bindingInput(primary),
    benchmark,
  });
}

describe("benchmark submission integrity", () => {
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
