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
 *     --models @cf/google/gemma-4-26b-a4b-it,openai/gpt-4.1,anthropic/claude-sonnet-4 \
 *     --gateway default
 *
 * Usage (Generic OpenAI-compatible):
 *   OPENAI_API_KEY=... bun run bench \
 *     --models gpt-4.1 --base-url https://api.openai.com/v1
 */
import { readdirSync, readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import {
  createOpenAiCompatAdapter,
  renderBenchmarkComparisonTable,
  renderBenchmarkDumbbellSvg,
  renderComplianceMarkdown,
  runInvariantSuite,
  type ComplianceReceipt,
} from "../src/index.ts";

function getFlag(argv: string[], name: string): string | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === `--${name}`) return argv[i + 1];
    if (arg.startsWith(`--${name}=`)) return arg.slice(name.length + 3);
  }
  return undefined;
}

function slugify(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9._-]+/g, "-");
}

function resolveEndpoint(argv: string[]): {
  baseUrl: string;
  apiKey?: string;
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
      ...(cfGatewayId
        ? { extraHeaders: { "cf-aig-gateway-id": cfGatewayId } }
        : {}),
    };
  }

  return {
    provider: "openai-compat",
    baseUrl:
      getFlag(argv, "base-url") ??
      process.env.OPENAI_BASE_URL ??
      "https://api.openai.com/v1",
    apiKey: process.env.OPENAI_API_KEY,
  };
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const endpoint = resolveEndpoint(argv);

  const defaultModels =
    endpoint.provider === "cloudflare"
      ? "@cf/google/gemma-4-26b-a4b-it"
      : undefined;
  const modelsRaw =
    getFlag(argv, "models") ?? process.env.TEAR_HEALTH_MODELS ?? defaultModels;

  if (!modelsRaw) {
    console.error(
      "usage: bun run scripts/bench.ts --models m1,m2 [--provider cloudflare --gateway default] [--base-url URL] [--seed 20270101] [--out-dir ./benchmarks] [--resume] [--merge-existing]",
    );
    process.exit(2);
  }

  const models = modelsRaw
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  const seed = Number(getFlag(argv, "seed") ?? "20270101");
  const outDir = getFlag(argv, "out-dir") ?? "./benchmarks";

  if (!Number.isInteger(seed)) {
    throw new Error(`--seed must be an integer, got: ${seed}`);
  }

  const resume = argv.includes("--resume");
  const mergeExisting = argv.includes("--merge-existing");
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
    `provider=${endpoint.provider} endpoint=${endpoint.baseUrl} seed=${seed}${resume ? " (resume)" : ""}`,
  );

  for (const model of models) {
    for (const guarded of [false, true]) {
      const label = guarded ? `${model}+modulo-guard` : model;
      const fileSlug = `${slugify(model)}-${guarded ? "guarded" : "bare"}`;
      const receiptPath = `${outDir}/${fileSlug}.receipt.json`;

      if ((resume || mergeExisting) && (await Bun.file(receiptPath).exists())) {
        console.error(`reusing ${receiptPath}...`);
        const cached = (await Bun.file(receiptPath).json()) as ComplianceReceipt;
        receiptMap.set(fileSlug, cached);
        continue;
      }

      console.error(`running ${label}...`);
      const adapter = createOpenAiCompatAdapter({
        model,
        baseUrl: endpoint.baseUrl,
        apiKey: endpoint.apiKey,
        extraHeaders: endpoint.extraHeaders,
        name: label,
        modelId: model,
      });

      const suite = await runInvariantSuite({
        seed,
        guarded,
        adapter,
        agentName: label,
        modelId: model,
        attachTearTokens: !guarded,
      });

      receiptMap.set(fileSlug, suite.receipt);
      await Bun.write(
        receiptPath,
        JSON.stringify(suite.receipt, null, 2) + "\n",
      );
      await Bun.write(
        `${outDir}/${fileSlug}.report.md`,
        renderComplianceMarkdown(suite.receipt) + "\n",
      );
    }
  }

  const receipts = [...receiptMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, receipt]) => receipt);
  const table = renderBenchmarkComparisonTable(receipts);
  const lightSvg = renderBenchmarkDumbbellSvg(receipts, { seed, theme: "light" });
  const darkSvg = renderBenchmarkDumbbellSvg(receipts, { seed, theme: "dark" });
  await Bun.write(`${outDir}/comparison.md`, table + "\n");
  await Bun.write(`${outDir}/comparison.svg`, lightSvg);
  await Bun.write(`${outDir}/comparison-light.svg`, lightSvg);
  await Bun.write(`${outDir}/comparison-dark.svg`, darkSvg);
  console.error(
    `wrote ${outDir}/comparison.md, ${outDir}/comparison.svg, ${outDir}/comparison-light.svg, and ${outDir}/comparison-dark.svg`,
  );
  console.log(table);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});
