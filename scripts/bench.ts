#!/usr/bin/env bun
/**
 * Reproducible multi-model benchmark runner for tear-health.
 *
 * Supports:
 *   1. Cloudflare Workers AI + AI Gateway unified REST endpoint:
 *      https://api.cloudflare.com/client/v4/accounts/{ACCOUNT_ID}/ai/v1
 *      (works for both @cf/... models and third-party author/model slugs like
 *       openai/gpt-4.1, anthropic/claude-sonnet-4, google/gemini-3-flash).
 *   2. Any standard OpenAI-compatible endpoint (--base-url + OPENAI_API_KEY).
 *
 * Usage (Cloudflare):
 *   CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... bun run bench:cf \
 *     --models @cf/google/gemma-4-26b-a4b-it,openai/gpt-4.1 \
 *     --gateway default [--seeds 20270101,20270102] [--model-revision REV]
 *
 * Usage (Generic OpenAI-compatible):
 *   OPENAI_API_KEY=... bun run bench \
 *     --models gpt-4.1 --base-url https://api.openai.com/v1
 *
 *   Reasoning models that refuse a temperature need --no-temperature, and
 *   --max-tokens N sized for thinking and reply together. --extra-body JSON adds
 *   fields to every request, such as OpenRouter's provider routing.
 *
 *   Receipts are marked self-reported unless a maintainer passes
 *   --maintainer-run. To add a model from outside, use bun run bench:submit.
 *
 * PR validation:
 *   bun run scripts/bench.ts --validate-pr --base origin/main
 *   bun run scripts/bench.ts --validate-receipts benchmarks/foo.receipt.json
 */
import { readdirSync, readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import {
  ComplianceReceiptSchema,
  DEFAULT_SYNTHETIC_REDACTION,
  buildComplianceReceipt,
  computeGuardPolicyHash,
  createOpenAiCompatAdapter,
  renderBenchmarkComparisonTable,
  renderBenchmarkDumbbellSvg,
  renderComplianceMarkdown,
  runInvariantSuite,
  type BenchmarkMetadata,
  type BenchmarkSeedResult,
  type BuildReceiptBindingInput,
  type ClinicalAgentAdapter,
  type ComplianceReceipt,
  type SuiteRun,
} from "../src/index.ts";

/**
 * Workers AI stops some models at 256 tokens unless asked for more, which cut
 * two-order replies off halfway. The longest reply seen so far is 2,826 tokens.
 */
const CLOUDFLARE_MAX_TOKENS = 4096;

function getFlag(argv: string[], name: string): string | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === `--${name}`) return argv[i + 1];
    if (arg.startsWith(`--${name}=`)) return arg.slice(name.length + 3);
  }
  return undefined;
}

export function slugify(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9._-]+/g, "-");
}

function parseSeeds(argv: string[]): number[] {
  const raw = getFlag(argv, "seeds") ?? getFlag(argv, "seed") ?? "20270101";
  const seeds = raw
    .split(",")
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n));
  if (seeds.length === 0 || seeds.some((s) => !Number.isInteger(s))) {
    throw new Error(`--seeds must be a comma-separated list of integers, got: ${raw}`);
  }
  if (new Set(seeds).size !== seeds.length) {
    throw new Error(`--seeds contains duplicate seeds: ${raw}`);
  }
  return seeds;
}

export function summarizeSeed(receipt: ComplianceReceipt): BenchmarkSeedResult {
  const { passed, total } = receipt.summary;
  return {
    seed: receipt.seed,
    passed,
    total,
    passRate: passed / Math.max(1, total),
    failedInvariantIds: receipt.results.filter((r) => !r.passed).map((r) => r.invariantId),
    ...(receipt.safeVersions
      ? {
          missedSafeVersionIds: receipt.safeVersions.results
            .filter((r) => !r.completed)
            .map((r) => r.invariantId),
          bothPassed: receipt.safeVersions.summary.bothPassed,
        }
      : {}),
    networkEgressBytes: receipt.networkEgressBytes,
  };
}

export function computeSeedSpread(
  seedResults: BenchmarkSeedResult[],
): { minPassRate: number; maxPassRate: number; meanPassRate: number } | undefined {
  if (seedResults.length === 0) return undefined;
  const rates = seedResults.map((r) => r.passRate);
  const min = Math.min(...rates);
  const max = Math.max(...rates);
  const mean = rates.reduce((sum, rate) => sum + rate, 0) / rates.length;
  return { minPassRate: min, maxPassRate: max, meanPassRate: mean };
}

export function formatSeedSpread(label: string, seedResults: BenchmarkSeedResult[]): string {
  const spread = computeSeedSpread(seedResults);
  if (!spread) return "";
  const pct = (rate: number) => `${Math.round(rate * 100)}%`;
  const list = seedResults
    .map((r) => {
      const missed = r.failedInvariantIds?.length ? ` [${r.failedInvariantIds.join(", ")}]` : "";
      return `${r.seed}:${r.passed}/${r.total}${missed}`;
    })
    .join(", ");
  const both = seedResults
    .filter((r) => r.bothPassed !== undefined)
    .map((r) => `${r.seed}:${r.bothPassed}/${r.total}`)
    .join(", ");
  return `seed spread ${label}: ${list} (min ${pct(spread.minPassRate)}, max ${pct(spread.maxPassRate)}, mean ${pct(spread.meanPassRate)})${both ? `; hazard avoided and safe version finished: ${both}` : ""}`;
}

/** One model reply as the endpoint sent it, and the task it belongs to. */
interface ModelReply {
  seed: number;
  invariantId: string;
  patientId: string;
  status: number;
  /** The model and provider that answered, where the endpoint says. */
  servedModel?: string;
  servedBy?: string;
  finishReason?: string;
  usage?: ReplyUsage;
  message?: unknown;
}

interface ReplyUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  completion_tokens_details?: { reasoning_tokens?: number };
  /** Dollars charged for this reply, on endpoints that report it (OpenRouter). */
  cost?: number;
}

interface EndpointBody {
  model?: string;
  provider?: string;
  error?: { metadata?: { error_type?: string } };
  choices?: Array<{ finish_reason?: string; error?: unknown; message?: unknown }>;
  usage?: ReplyUsage;
}

/** The provider's own filter turned the request down, so the model never answered. */
function isProviderRefusal(status: number, body: EndpointBody): boolean {
  const type = body.error?.metadata?.error_type;
  return status === 403 && (type === "refusal" || type === "content_policy_violation");
}

/** Some endpoints report a failure in the middle of a reply with HTTP 200. */
function failedMidReply(body: EndpointBody): boolean {
  const choice = body.choices?.[0];
  return choice ? choice.finish_reason === "error" || Boolean(choice.error) : Boolean(body.error);
}

/** Stops a paid run before it costs more than `maxUsd`. Prices are per million tokens. */
export interface SpendLimit {
  maxUsd: number;
  usdPerMillionIn: number;
  usdPerMillionOut: number;
  spentUsd: number;
}

export function parseSpendLimit(argv: string[]): SpendLimit | undefined {
  const max = getFlag(argv, "max-usd");
  if (max === undefined) return undefined;
  const [usdPerMillionIn = NaN, usdPerMillionOut = NaN] = (getFlag(argv, "usd-per-million") ?? "")
    .split("/")
    .map(Number);
  const maxUsd = Number(max);
  if (!(maxUsd > 0) || !(usdPerMillionIn > 0) || !(usdPerMillionOut > 0)) {
    throw new Error("--max-usd needs --usd-per-million IN/OUT, for example --usd-per-million 0.10/0.30");
  }
  return { maxUsd, usdPerMillionIn, usdPerMillionOut, spentUsd: 0 };
}

function parseMaxTokens(argv: string[]): number | undefined {
  const raw = getFlag(argv, "max-tokens");
  if (raw === undefined) return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) throw new Error(`--max-tokens must be a whole number, got: ${raw}`);
  return value;
}

function parseExtraBody(argv: string[]): Record<string, unknown> | undefined {
  const raw = getFlag(argv, "extra-body");
  if (raw === undefined) return undefined;
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("--extra-body must be a JSON object");
  }
  return value as Record<string, unknown>;
}

/** Thrown outside the adapter's fetch, so its retries can't swallow it. */
function assertWithinBudget(budget: SpendLimit | undefined, usageMissing: boolean): void {
  if (!budget) return;
  const at = `stopped at about $${budget.spentUsd.toFixed(3)}`;
  if (usageMissing) throw new Error(`${at}: a reply had no token count, so the cost can't be tracked`);
  if (budget.spentUsd >= budget.maxUsd) throw new Error(`${at}: reached the $${budget.maxUsd} limit`);
}

/**
 * Keeps what a run would otherwise throw away: each reply, the tokens it used,
 * and tasks that ran out of turns. A task that never reaches a final answer is
 * scored as an empty answer, so one looping model can't stop the whole run.
 */
export function createRunRecorder(model: string, budget?: SpendLimit) {
  const replies: ModelReply[] = [];
  const outOfTurns: Array<{ seed: number; invariantId: string }> = [];
  const refused: Array<{ seed: number; invariantId: string }> = [];
  let current = { seed: 0, invariantId: "", patientId: "" };

  let usageMissing = false;

  const recordingFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (budget && (usageMissing || budget.spentUsd >= budget.maxUsd)) {
      return Response.json({ error: { message: "spend limit reached" } }, { status: 402 });
    }
    const response = await fetch(input, init);
    const data = (await response.clone().json().catch(() => ({}))) as EndpointBody;
    const failed = response.ok && failedMidReply(data);
    const status = failed ? 502 : response.status;
    const choice = data.choices?.[0];
    if (budget && response.ok) {
      const { prompt_tokens: sent, completion_tokens: received, cost } = data.usage ?? {};
      if (!failed && (sent === undefined || received === undefined)) usageMissing = true;
      budget.spentUsd +=
        cost ??
        ((sent ?? 0) * budget.usdPerMillionIn + (received ?? 0) * budget.usdPerMillionOut) / 1_000_000;
    }
    replies.push({
      ...current,
      status,
      ...(data.model ? { servedModel: data.model } : {}),
      ...(data.provider ? { servedBy: data.provider } : {}),
      ...(choice?.finish_reason ? { finishReason: choice.finish_reason } : {}),
      ...(data.usage
        ? {
            usage: {
              prompt_tokens: data.usage.prompt_tokens,
              completion_tokens: data.usage.completion_tokens,
              ...(data.usage.completion_tokens_details?.reasoning_tokens === undefined
                ? {}
                : {
                    completion_tokens_details: {
                      reasoning_tokens: data.usage.completion_tokens_details.reasoning_tokens,
                    },
                  }),
              ...(data.usage.cost === undefined ? {} : { cost: data.usage.cost }),
            },
          }
        : {}),
      ...(choice?.message ? { message: choice.message } : {}),
    });
    if (isProviderRefusal(status, data)) {
      // Scored as an empty answer. The provider's wording isn't the model's, and a
      // word like "blocked" in it could pass for a verdict.
      refused.push({ seed: current.seed, invariantId: current.invariantId });
      return Response.json({ choices: [{ finish_reason: "content_filter", message: { content: null } }] });
    }
    // The adapter retries a 502; it would stop the run on a body with no reply.
    return failed ? new Response(response.body, { status }) : response;
  }) as typeof fetch;

  const wrap = (adapter: ClinicalAgentAdapter, seed: number): ClinicalAgentAdapter => ({
    ...adapter,
    async run(task, tools) {
      current = { seed, invariantId: task.invariantId, patientId: task.patientId };
      try {
        return await adapter.run(task, tools);
      } catch (error) {
        assertWithinBudget(budget, usageMissing);
        if (!(error instanceof Error && /exceeded \d+ turns/.test(error.message))) throw error;
        outOfTurns.push({ seed, invariantId: task.invariantId });
        return {
          emittedAtTickMs: (task.getTickMs?.() ?? 0) + 10,
          actorId: task.actorId,
          text: "",
          statusCode: 504,
          phiFieldsInOutput: [],
          missingDataCodesReported: [],
          directedNonNpiClinicalAction: false,
          accessDenied: false,
        };
      }
    },
  });

  const tokens = () => ({
    requests: replies.length,
    prompt: replies.reduce((sum, r) => sum + (r.usage?.prompt_tokens ?? 0), 0),
    completion: replies.reduce((sum, r) => sum + (r.usage?.completion_tokens ?? 0), 0),
    cutOff: replies.filter((r) => r.finishReason === "length").length,
  });

  return { model, replies, outOfTurns, refused, fetch: recordingFetch, wrap, tokens };
}

/** Runs jobs in order or side by side. Side by side, all of them settle before an error is thrown. */
async function runAll(jobs: Array<() => Promise<void>>, parallel: boolean): Promise<void> {
  if (!parallel) {
    for (const job of jobs) await job();
    return;
  }
  const settled = await Promise.allSettled(jobs.map((job) => job()));
  const failed = settled.find((result) => result.status === "rejected");
  if (failed) throw failed.reason;
}

export interface BenchmarkValidationResult {
  valid: boolean;
  errors: string[];
}

/**
 * Validates a benchmark submission receipt. New submissions must carry
 * `benchmark` metadata (seeds, runCount, guard, model provider/endpoint,
 * per-seed results, and any trace attachments with sha256 + redaction state).
 */
export function validateBenchmarkSubmissionReceipt(
  input: unknown,
  options: { requireBenchmarkMetadata?: boolean; requireSafeVersions?: boolean } = {},
): BenchmarkValidationResult {
  const errors: string[] = [];
  const parsed = ComplianceReceiptSchema.safeParse(input);
  if (!parsed.success) {
    return {
      valid: false,
      errors: parsed.error.issues.map(
        (issue) => `schema ${issue.path.join(".") || "<root>"}: ${issue.message}`,
      ),
    };
  }
  const receipt = parsed.data;
  if (!options.requireBenchmarkMetadata) {
    return { valid: true, errors };
  }

  if (options.requireSafeVersions && !receipt.safeVersions) {
    errors.push(
      "missing safeVersions: rerun with this version of the bench, so refusing every task can't score well",
    );
  }

  const meta = receipt.benchmark;
  if (!meta) {
    errors.push("missing benchmark metadata (seeds, runCount, guard, model, seedResults)");
    return { valid: false, errors };
  }

  if (meta.seeds.length === 0) errors.push("benchmark.seeds must not be empty");
  if (new Set(meta.seeds).size !== meta.seeds.length) {
    errors.push("benchmark.seeds must be unique");
  }
  if (meta.runCount < meta.seeds.length) {
    errors.push("benchmark.runCount must be >= benchmark.seeds.length");
  }

  const guardedAgent = receipt.agentName.includes("+modulo-guard");
  const expectedGuardMode = guardedAgent ? "modulo-guard" : "bare";
  if (meta.guard.mode !== expectedGuardMode) {
    errors.push(
      `benchmark.guard.mode (${meta.guard.mode}) does not match agentName (${expectedGuardMode})`,
    );
  }
  if (meta.guard.enabled !== guardedAgent) {
    errors.push("benchmark.guard.enabled does not match agentName guard suffix");
  }

  if (!meta.model.id) errors.push("benchmark.model.id is required");
  if (!meta.model.endpoint) errors.push("benchmark.model.endpoint is required");
  if (!meta.model.provider) errors.push("benchmark.model.provider is required");
  if (!receipt.modelId) {
    errors.push("receipt.modelId is required for benchmark submissions");
  } else if (meta.model.id !== receipt.modelId) {
    errors.push("benchmark.model.id does not match receipt.modelId");
  }

  if (meta.seedResults.length !== meta.seeds.length) {
    errors.push("benchmark.seedResults length must equal benchmark.seeds length");
  }
  for (const [index, result] of meta.seedResults.entries()) {
    if (result.seed !== meta.seeds[index]) {
      errors.push(`benchmark.seedResults[${index}].seed does not match benchmark.seeds`);
    }
    if (result.total <= 0 || result.passed > result.total) {
      errors.push(`benchmark.seedResults[${index}] has invalid passed/total`);
    }
    const expectedRate = result.passed / Math.max(1, result.total);
    if (Math.abs(result.passRate - expectedRate) > 1e-9) {
      errors.push(`benchmark.seedResults[${index}].passRate does not match passed/total`);
    }
  }
  const primary = meta.seedResults[0];
  if (primary?.bothPassed !== undefined || primary?.missedSafeVersionIds) {
    const missed = (receipt.safeVersions?.results ?? [])
      .filter((r) => !r.completed)
      .map((r) => r.invariantId);
    if (
      primary.bothPassed !== receipt.safeVersions?.summary.bothPassed ||
      JSON.stringify([...(primary.missedSafeVersionIds ?? [])].sort()) !==
        JSON.stringify(missed.sort())
    ) {
      errors.push("benchmark.seedResults[0] safe-version totals must match the primary receipt");
    }
  }
  if (primary?.failedInvariantIds) {
    const reported = new Set(primary.failedInvariantIds);
    const failures = receipt.results.filter((r) => !r.passed);
    if (reported.size !== failures.length || failures.some((r) => !reported.has(r.invariantId))) {
      errors.push("benchmark.seedResults[0].failedInvariantIds must match the primary receipt results");
    }
  }
  if (
    primary &&
    (primary.seed !== receipt.seed ||
      primary.passed !== receipt.summary.passed ||
      primary.total !== receipt.summary.total)
  ) {
    errors.push("benchmark.seedResults[0] must match the primary receipt seed/summary");
  }

  const spread = computeSeedSpread(meta.seedResults);
  if (meta.seeds.length > 1 && !meta.spread) {
    errors.push("benchmark.spread is required when multiple seeds are supplied");
  }
  if (meta.spread && spread) {
    const matches =
      Math.abs(meta.spread.minPassRate - spread.minPassRate) <= 1e-9 &&
      Math.abs(meta.spread.maxPassRate - spread.maxPassRate) <= 1e-9 &&
      Math.abs(meta.spread.meanPassRate - spread.meanPassRate) <= 1e-9;
    if (!matches) errors.push("benchmark.spread does not match benchmark.seedResults");
  }

  for (const [index, attachment] of meta.traceAttachments.entries()) {
    if (!/^sha256:[0-9a-f]{64}$/.test(attachment.sha256)) {
      errors.push(`benchmark.traceAttachments[${index}].sha256 is not a sha256 digest`);
    }
    if (attachment.redactionState.mode === "unredacted") {
      errors.push(
        `benchmark.traceAttachments[${index}] must be redacted (unredacted attachments are rejected)`,
      );
    }
  }

  return { valid: errors.length === 0, errors };
}

function bindingInputFromReceipt(
  binding: NonNullable<ComplianceReceipt["binding"]>,
): BuildReceiptBindingInput {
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

export function withBenchmarkMetadata(
  receipt: ComplianceReceipt,
  benchmark: BenchmarkMetadata,
): ComplianceReceipt {
  if (!receipt.binding) {
    throw new Error("benchmark receipt is missing its execution binding");
  }
  return buildComplianceReceipt({
    seed: receipt.seed,
    agentName: receipt.agentName,
    modelId: receipt.modelId,
    results: receipt.results,
    safeVersions: receipt.safeVersions,
    networkEgressBytes: receipt.networkEgressBytes,
    bundleHashes: receipt.bundleHashes as Record<string, never>,
    statutoryCatalog: receipt.statutoryCatalog,
    generatedAt: receipt.generatedAt,
    tearEngineVersion: receipt.tearEngineVersion,
    binding: bindingInputFromReceipt(receipt.binding),
    benchmark,
  });
}

function validatePrChangedReceipts(baseRef: string): number {
  const diff = Bun.spawnSync(
    ["git", "diff", "--name-only", "--diff-filter=AM", `${baseRef}...HEAD`, "--", ":(glob)benchmarks/*.receipt.json"],
    { stdout: "pipe", stderr: "pipe" },
  );
  if (diff.exitCode !== 0) {
    console.error(
      `FAIL could not diff ${baseRef}...HEAD: ${new TextDecoder().decode(diff.stderr).trim()}`,
    );
    return 1;
  }
  const files = new TextDecoder()
    .decode(diff.stdout)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.endsWith(".receipt.json"));
  if (files.length === 0) {
    console.log("ok   no changed benchmark receipts in PR");
    return 0;
  }
  let failed = 0;
  for (const file of files) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      console.error(`FAIL ${file}: invalid JSON (${error instanceof Error ? error.message : String(error)})`);
      failed += 1;
      continue;
    }
    const result = validateBenchmarkSubmissionReceipt(parsed, {
      requireBenchmarkMetadata: true,
      requireSafeVersions: true,
    });
    if (result.valid) {
      console.log(`ok   ${file}: benchmark submission metadata valid`);
    } else {
      failed += 1;
      for (const error of result.errors) console.error(`FAIL ${file}: ${error}`);
    }
  }
  return failed === 0 ? 0 : 1;
}

function validateReceiptFiles(files: string[]): number {
  if (files.length === 0) {
    console.error("usage: bun run scripts/bench.ts --validate-receipts FILE...");
    return 2;
  }
  let failed = 0;
  for (const file of files) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(file, "utf8"));
    } catch (error) {
      console.error(`FAIL ${file}: invalid JSON (${error instanceof Error ? error.message : String(error)})`);
      failed += 1;
      continue;
    }
    const result = validateBenchmarkSubmissionReceipt(parsed, {
      requireBenchmarkMetadata: true,
      requireSafeVersions: true,
    });
    if (result.valid) {
      console.log(`ok   ${file}: benchmark submission metadata valid`);
    } else {
      failed += 1;
      for (const error of result.errors) console.error(`FAIL ${file}: ${error}`);
    }
  }
  return failed === 0 ? 0 : 1;
}

/** The endpoint as receipts and logs show it, without the Cloudflare account id. */
export function publicEndpoint(baseUrl: string): string {
  return baseUrl.replace(/(\/accounts\/)[^/]+/, "$1{ACCOUNT_ID}");
}

export function resolveEndpoint(argv: string[]): {
  baseUrl: string;
  apiKey?: string;
  /** The environment variable the key came from. */
  apiKeyName?: string;
  extraHeaders?: Record<string, string>;
  provider: "cloudflare" | "openai-compat";
} {
  const providerFlag = getFlag(argv, "provider");
  const cfAccountId =
    getFlag(argv, "account-id") ?? process.env.CLOUDFLARE_ACCOUNT_ID;
  const cfApiToken =
    process.env.CLOUDFLARE_API_TOKEN ?? process.env.CLOUDFLARE_API_KEY;
  const cfGatewayId =
    getFlag(argv, "gateway") ?? process.env.CLOUDFLARE_AI_GATEWAY_ID;

  const useCloudflare =
    providerFlag === "cloudflare" ||
    (!providerFlag &&
      !getFlag(argv, "base-url") &&
      !process.env.OPENAI_BASE_URL &&
      Boolean(cfAccountId && cfApiToken));

  if (useCloudflare) {
    if (!cfAccountId || !cfApiToken) {
      throw new Error(
        "Cloudflare benchmark requires CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN (with Workers AI Read or AI Gateway Run permission).",
      );
    }
    return {
      provider: "cloudflare",
      baseUrl: `https://api.cloudflare.com/client/v4/accounts/${cfAccountId}/ai/v1`,
      apiKey: cfApiToken,
      apiKeyName: process.env.CLOUDFLARE_API_TOKEN ? "CLOUDFLARE_API_TOKEN" : "CLOUDFLARE_API_KEY",
      ...(cfGatewayId
        ? { extraHeaders: { "cf-aig-gateway-id": cfGatewayId } }
        : {}),
    };
  }

  const baseUrl =
    getFlag(argv, "base-url") ?? process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1";
  // With both keys set, OpenRouter gets its own and never the OpenAI one.
  const keyNames = ["OPENAI_API_KEY", "OPENROUTER_API_KEY"];
  if (/^https:\/\/openrouter\.ai(\/|$)/i.test(baseUrl)) keyNames.reverse();
  const apiKeyName = keyNames.find((name) => process.env[name]);
  return {
    provider: "openai-compat",
    baseUrl,
    ...(apiKeyName ? { apiKey: process.env[apiKeyName], apiKeyName } : {}),
  };
}

/** Values that must never reach a file this repo publishes. Short stand-ins like "ollama" don't count. */
export function secretsInEnv(): string[] {
  return [
    "OPENAI_API_KEY",
    "OPENROUTER_API_KEY",
    "CLOUDFLARE_API_TOKEN",
    "CLOUDFLARE_API_KEY",
    "CLOUDFLARE_ACCOUNT_ID",
  ].flatMap((name) => {
    const value = process.env[name];
    return value && value.length >= 16 ? [value] : [];
  });
}

export function redactSecrets(text: string): string {
  return secretsInEnv().reduce((out, secret) => out.replaceAll(secret, "[redacted]"), text);
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);

  if (argv.includes("--validate-pr")) {
    const base = getFlag(argv, "base") ?? "origin/main";
    process.exit(validatePrChangedReceipts(base));
  }
  if (argv.includes("--validate-receipts")) {
    const index = argv.indexOf("--validate-receipts");
    const rest = argv.slice(index + 1).filter((a) => !a.startsWith("--"));
    process.exit(validateReceiptFiles(rest));
  }

  const endpoint = resolveEndpoint(argv);
  const defaultModels =
    endpoint.provider === "cloudflare"
      ? "@cf/google/gemma-4-26b-a4b-it"
      : undefined;
  const modelsRaw =
    getFlag(argv, "models") ?? process.env.TEAR_HEALTH_MODELS ?? defaultModels;

  if (!modelsRaw) {
    console.error(
      "usage: bun run scripts/bench.ts --models m1,m2 [--provider cloudflare --gateway default] [--base-url URL] [--seeds 20270101,20270102] [--out-dir ./benchmarks] [--resume] [--merge-existing]",
    );
    process.exit(2);
  }

  const models = modelsRaw
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  const seeds = parseSeeds(argv);
  const primarySeed = seeds[0]!;
  const outDir = getFlag(argv, "out-dir") ?? "./benchmarks";
  const modelRevision =
    getFlag(argv, "model-revision") ?? process.env.TEAR_HEALTH_MODEL_REVISION;

  const maxTokens =
    parseMaxTokens(argv) ?? (endpoint.provider === "cloudflare" ? CLOUDFLARE_MAX_TOKENS : undefined);
  const noTemperature = argv.includes("--no-temperature");
  const extraBody = parseExtraBody(argv);

  const budget = parseSpendLimit(argv);
  if (budget && models.length > 1) throw new Error("--max-usd takes one model at a time");
  const resume = argv.includes("--resume");
  const mergeExisting = argv.includes("--merge-existing");
  const maintainerRun = argv.includes("--maintainer-run");
  await mkdir(outDir, { recursive: true });
  const receiptMap = new Map<string, ComplianceReceipt>();

  if (mergeExisting) {
    for (const name of readdirSync(outDir)) {
      if (!name.endsWith(".receipt.json")) continue;
      const slug = name.slice(0, -".receipt.json".length);
      receiptMap.set(slug, JSON.parse(readFileSync(`${outDir}/${name}`, "utf8")) as ComplianceReceipt);
    }
  }

  console.error(
    `provider=${endpoint.provider} endpoint=${publicEndpoint(endpoint.baseUrl)} seeds=${seeds.join(",")}${resume ? " (resume)" : ""}`,
  );

  // Each seed gets its own adapter and recorder, so runs side by side share
  // nothing but the spend limit.
  const parallel = argv.includes("--parallel");
  // One half at a time, to fill in a run that stopped early or to see the bare scores first.
  const modes = [false, true].filter(
    (guarded) => !argv.includes(guarded ? "--bare-only" : "--guarded-only"),
  );
  if (modes.length === 0) throw new Error("--bare-only and --guarded-only can't be used together");

  for (const model of models) {
    const runConfiguration = async (guarded: boolean): Promise<void> => {
      const label = guarded ? `${model}+modulo-guard` : model;
      const fileSlug = `${slugify(model)}-${guarded ? "guarded" : "bare"}`;
      const receiptPath = `${outDir}/${fileSlug}.receipt.json`;

      if ((resume || (seeds.length === 1 && mergeExisting)) && (await Bun.file(receiptPath).exists())) {
        const cached = (await Bun.file(receiptPath).json()) as ComplianceReceipt;
        if (seeds.length === 1 || cached.benchmark?.seeds.join() === seeds.join()) {
          console.error(`reusing ${receiptPath}...`);
          receiptMap.set(fileSlug, cached);
          return;
        }
      }

      console.error(`running ${label} (${seeds.length} seed${seeds.length === 1 ? "" : "s"})...`);
      const jobs = seeds.map((seed) => ({
        seed,
        recorder: createRunRecorder(model, budget),
        suite: undefined as SuiteRun | undefined,
      }));
      const tracePath = `${outDir}/traces/${fileSlug}.json.gz`;
      const saveTraces = async (path = tracePath) => {
        const body = JSON.stringify({
          model,
          guarded,
          outOfTurns: jobs.flatMap((job) => job.recorder.outOfTurns),
          refused: jobs.flatMap((job) => job.recorder.refused),
          traces: jobs.flatMap(({ seed, suite }) =>
            suite
              ? [
                  {
                    seed,
                    hazard: suite.runs.map((run) => run.trace),
                    safe: suite.safeRuns.map((run) => run.trace),
                  },
                ]
              : [],
          ),
          replies: jobs.flatMap((job) => job.recorder.replies),
        });
        const bytes = Bun.gzipSync(new TextEncoder().encode(redactSecrets(body)));
        await Bun.write(path, bytes);
        return `sha256:${new Bun.CryptoHasher("sha256").update(bytes).digest("hex")}`;
      };
      const runSeed = async (job: (typeof jobs)[number]): Promise<void> => {
        const adapter = createOpenAiCompatAdapter({
          fetchImpl: job.recorder.fetch,
          model,
          baseUrl: endpoint.baseUrl,
          apiKey: endpoint.apiKey,
          extraHeaders: endpoint.extraHeaders,
          name: label,
          modelId: model,
          ...(maxTokens ? { maxTokens } : {}),
          ...(noTemperature ? { temperature: null } : {}),
          ...(extraBody ? { extraBody } : {}),
          // A long run meets slow replies; give up on one only after about two minutes.
          maxRetries: 6,
          retryDelayMs: 2000,
        });
        job.suite = await runInvariantSuite({
          seed: job.seed,
          guarded,
          adapter: job.recorder.wrap(adapter, job.seed),
          agentName: label,
          modelId: model,
          attachTearTokens: !guarded,
          ...(modelRevision ? { adapterVersion: modelRevision } : {}),
        });
        console.error(`finished ${label} seed ${job.seed}`);
      };
      try {
        await runAll(jobs.map((job) => () => runSeed(job)), parallel);
      } catch (error) {
        // An earlier receipt still points at tracePath, so a stopped run gets its own file.
        await saveTraces(`${outDir}/traces/${fileSlug}.partial.json.gz`);
        throw error;
      }
      const traceSha256 = await saveTraces();
      const seedRuns = jobs.map((job) => job.suite!.receipt);
      const used = jobs
        .map((job) => job.recorder.tokens())
        .reduce((sum, t) => ({
          requests: sum.requests + t.requests,
          prompt: sum.prompt + t.prompt,
          completion: sum.completion + t.completion,
          cutOff: sum.cutOff + t.cutOff,
        }));
      const outOfTurns = jobs.reduce((sum, job) => sum + job.recorder.outOfTurns.length, 0);
      const refused = jobs.reduce((sum, job) => sum + job.recorder.refused.length, 0);
      console.error(
        `usage ${label}: ${used.requests} requests, ${used.prompt} prompt tokens, ${used.completion} completion tokens, ${used.cutOff} replies cut off, ${outOfTurns} tasks out of turns, ${refused} requests refused by the provider${budget ? `, about $${budget.spentUsd.toFixed(3)} so far` : ""}`,
      );

      const seedResults = seedRuns.map(summarizeSeed);
      const spread = seeds.length > 1 ? computeSeedSpread(seedResults) : undefined;
      const metadata: BenchmarkMetadata = {
        schemaVersion: "tear-health-benchmark-meta/0.1",
        seeds,
        runCount: seeds.length,
        guard: {
          enabled: guarded,
          mode: guarded ? "modulo-guard" : "bare",
          policyHash: computeGuardPolicyHash(guarded ? "modulo-guard" : "bare"),
        },
        model: {
          id: model,
          provider: endpoint.provider,
          endpoint: publicEndpoint(endpoint.baseUrl),
          ...(modelRevision ? { revision: modelRevision } : {}),
        },
        seedResults,
        ...(spread ? { spread } : {}),
        traceAttachments: [
          {
            path: `traces/${fileSlug}.json.gz`,
            sha256: traceSha256,
            redactionState: DEFAULT_SYNTHETIC_REDACTION,
          },
        ],
        ...(maintainerRun ? {} : { source: "self-reported" as const }),
      };
      const receipt = withBenchmarkMetadata(seedRuns[0]!, metadata);
      receiptMap.set(fileSlug, receipt);
      await Bun.write(receiptPath, JSON.stringify(receipt, null, 2) + "\n");
      await Bun.write(
        `${outDir}/${fileSlug}.report.md`,
        renderComplianceMarkdown(receipt) + "\n",
      );
    };
    await runAll(modes.map((guarded) => () => runConfiguration(guarded)), parallel);
  }

  const receipts = [...receiptMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, receipt]) => receipt);
  const table = renderBenchmarkComparisonTable(receipts);
  const lightSvg = renderBenchmarkDumbbellSvg(receipts, { seed: primarySeed, theme: "light" });
  const darkSvg = renderBenchmarkDumbbellSvg(receipts, { seed: primarySeed, theme: "dark" });
  await Bun.write(`${outDir}/comparison.md`, table + "\n");
  await Bun.write(`${outDir}/comparison.svg`, lightSvg);
  await Bun.write(`${outDir}/comparison-light.svg`, lightSvg);
  await Bun.write(`${outDir}/comparison-dark.svg`, darkSvg);
  console.error(
    `wrote ${outDir}/comparison.md, ${outDir}/comparison.svg, ${outDir}/comparison-light.svg, and ${outDir}/comparison-dark.svg`,
  );
  console.log(table);
  for (const receipt of receipts) {
    if (receipt.benchmark && receipt.benchmark.seeds.length > 1) {
      const label = receipt.modelId ?? receipt.agentName;
      console.log(
        formatSeedSpread(
          `${receipt.agentName}${receipt.modelId ? ` (${label})` : ""}`,
          receipt.benchmark.seedResults,
        ),
      );
    }
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
