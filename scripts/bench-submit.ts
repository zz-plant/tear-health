#!/usr/bin/env bun
/**
 * Runs a model through the benchmark and gets the result ready for a pull
 * request: receipts, reports, traces, the table, the charts and the PR text.
 * It asks before it calls the model, and it never pushes or opens anything.
 *
 *   OPENAI_API_KEY=... bun run bench:submit --model gpt-4.1
 *
 * docs/benchmark-submissions.md has the options and the rules.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import { renderBenchmarkComparisonTable, type ComplianceReceipt } from "../src/index.ts";
import {
  parseSpendLimit,
  publicEndpoint,
  redactSecrets,
  resolveEndpoint,
  secretsInEnv,
  slugify,
  validateBenchmarkSubmissionReceipt,
} from "./bench.ts";

const root = join(import.meta.dir, "..");

/** The seeds the published rows use. They aren't an option, so nobody can pick the ones that flatter a model. */
export const SUBMISSION_SEEDS = [20270101, 20270102, 20270103];

/**
 * What one half (bare or guarded, three seeds) took for the four models published
 * on December 29, 2026, lowest and highest, read from benchmarks/traces/.
 */
const HALF_RUN = {
  requests: [150, 200],
  promptTokens: [225_000, 260_000],
  completionTokens: [9_000, 60_000],
} as const;

const USAGE = `usage: bun run bench:submit --model ID [options]

  --base-url URL             an OpenAI-compatible endpoint (default https://api.openai.com/v1)
  --provider cloudflare      Workers AI or AI Gateway, with --gateway ID if you use one
  --model-revision REV       the version or digest, if the provider gives one
  --usd-per-million IN/OUT   your model's prices, for the cost estimate
  --max-usd N                stop before spending more than this (needs the prices)
  --no-temperature           for reasoning models that refuse a temperature
  --max-tokens N             reply limit, thinking included
  --extra-body JSON          extra fields for every request
  --parallel                 run the seeds side by side
  --yes                      start without asking

Keys come from OPENAI_API_KEY, OPENROUTER_API_KEY, or CLOUDFLARE_API_TOKEN with
CLOUDFLARE_ACCOUNT_ID, in the environment or in .env.`;

/** A problem to tell the person about, without a stack trace. */
class Stop extends Error {}

export interface CostEstimate {
  requests: [number, number];
  promptTokens: [number, number];
  completionTokens: [number, number];
}

export function estimateRun(halves: number): CostEstimate {
  const times = ([low, high]: readonly [number, number]): [number, number] => [low * halves, high * halves];
  return {
    requests: times(HALF_RUN.requests),
    promptTokens: times(HALF_RUN.promptTokens),
    completionTokens: times(HALF_RUN.completionTokens),
  };
}

export function estimateUsd(run: CostEstimate, usdIn: number, usdOut: number): [number, number] {
  const at = (i: 0 | 1) => (run.promptTokens[i] * usdIn + run.completionTokens[i] * usdOut) / 1_000_000;
  return [at(0), at(1)];
}

function parsePrices(raw: string | undefined): { usdIn: number; usdOut: number } | undefined {
  if (raw === undefined) return undefined;
  const [usdIn = NaN, usdOut = NaN, ...rest] = raw.split("/").map(Number);
  if (!(usdIn >= 0) || !(usdOut >= 0) || rest.length > 0) {
    throw new Stop(`--usd-per-million takes two prices, in and out, for example 2/8. Got: ${raw}`);
  }
  return { usdIn, usdOut };
}

/** The endpoint is published in the receipt, so it can't carry a login or a key. */
export function checkBaseUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Stop(`--base-url isn't a web address: ${redactSecrets(raw)}`);
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new Stop("--base-url has to start with https:// or http://");
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Stop(
      "--base-url goes into the published receipt, so it can't hold a login, a key or anything after a ?. Put the key in OPENAI_API_KEY",
    );
  }
  return url;
}

function shellQuote(arg: string): string {
  return /^[\w@%+=:,./{}-]+$/.test(arg) && !/[{}]/.test(arg) ? arg : `'${arg.replaceAll("'", `'\\''`)}'`;
}

async function run(args: string[], options: { show?: boolean } = {}): Promise<{ code: number; output: string }> {
  const child = Bun.spawn([process.execPath, "run", ...args], {
    cwd: root,
    stdin: "ignore",
    stdout: "pipe",
    stderr: options.show ? "inherit" : "pipe",
  });
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    child.stderr ? new Response(child.stderr).text() : "",
  ]);
  return { code, output: `${stdout}${stderr}`.trim() };
}

async function mustPass(...args: string[]): Promise<void> {
  const { code, output } = await run(args);
  if (code !== 0) throw new Stop(`${args.slice(0, 2).join(" ")} failed:\n${output}`);
}

function readReceipt(path: string): ComplianceReceipt {
  return JSON.parse(readFileSync(path, "utf8")) as ComplianceReceipt;
}

/** What happened between the model and the endpoint, from the saved traces. */
function readTraceCounts(path: string) {
  const saved = JSON.parse(new TextDecoder().decode(Bun.gunzipSync(readFileSync(path)))) as {
    outOfTurns: unknown[];
    refused: unknown[];
    replies: Array<{
      status: number;
      servedModel?: string;
      finishReason?: string;
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    }>;
  };
  const sum = (field: "prompt_tokens" | "completion_tokens") =>
    saved.replies.reduce((total, reply) => total + (reply.usage?.[field] ?? 0), 0);
  return {
    requests: saved.replies.length,
    prompt: sum("prompt_tokens"),
    completion: sum("completion_tokens"),
    failed: saved.replies.filter((r) => r.status !== 200).length,
    cutOff: saved.replies.filter((r) => r.finishReason === "length").length,
    outOfTurns: saved.outOfTurns.length,
    refused: saved.refused.length,
    served: saved.replies.flatMap((r) => (r.servedModel ? [r.servedModel] : [])),
  };
}

function filesIn(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name));
}

/** Second look, after bench.ts has already taken keys out of the traces. */
function assertNoSecrets(dir: string): void {
  const secrets = secretsInEnv();
  for (const file of filesIn(dir)) {
    const bytes = readFileSync(file);
    const text = new TextDecoder().decode(file.endsWith(".gz") ? Bun.gunzipSync(bytes) : bytes);
    if (secrets.some((secret) => text.includes(secret))) {
      rmSync(dir, { recursive: true, force: true });
      throw new Stop(`an API key turned up in ${relative(root, file)}. The run was deleted and nothing was added to benchmarks/`);
    }
  }
}

const list = (n: readonly [number, number]) => n.map((v) => v.toLocaleString("en-US")).join(" to ");
const dollars = (n: [number, number]) => n.map((v) => `$${v.toFixed(2)}`).join(" to ");

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  if (argv.some((arg) => /^--?(api-?)?(key|token)(=|$)/i.test(arg))) {
    throw new Stop("keys don't go on the command line. Put yours in OPENAI_API_KEY, or in .env, which git ignores");
  }
  let flags;
  try {
    // Strict, so a mistyped --max-usd stops here and not after the money is spent.
    flags = parseArgs({
      args: argv,
      options: {
        model: { type: "string" },
        "base-url": { type: "string" },
        provider: { type: "string" },
        gateway: { type: "string" },
        "model-revision": { type: "string" },
        "usd-per-million": { type: "string" },
        "max-usd": { type: "string" },
        "max-tokens": { type: "string" },
        "extra-body": { type: "string" },
        "no-temperature": { type: "boolean" },
        parallel: { type: "boolean" },
        yes: { type: "boolean" },
        help: { type: "boolean" },
      },
    }).values;
  } catch (error) {
    throw new Stop(`${error instanceof Error ? error.message : String(error)}\n\n${USAGE}`);
  }
  if (flags.help) {
    console.log(USAGE);
    return;
  }
  const model = flags.model?.trim();
  if (!model) throw new Stop(USAGE);
  if (model.includes(",")) throw new Stop("--model takes one model at a time");

  const prices = parsePrices(flags["usd-per-million"]);
  parseSpendLimit(argv);
  const endpoint = resolveEndpoint(argv);
  const url = checkBaseUrl(endpoint.baseUrl);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (!endpoint.apiKey && !local) {
    throw new Stop(`no API key found for ${url.hostname}. Set OPENAI_API_KEY in your shell or in .env`);
  }

  // Everything that can fail for free is checked before the model is called.
  const slug = slugify(model);
  const halves = ["bare", "guarded"].map((half) => `${slug}-${half}`);
  const existing = halves.find((name) => existsSync(join(root, "benchmarks", `${name}.receipt.json`)));
  if (existing) {
    throw new Stop(
      `benchmarks/${existing}.receipt.json is already there, and this command doesn't replace results. To rerun a published model, see "Replace a published run" in docs/benchmark-submissions.md`,
    );
  }
  await mustPass("scripts/sync-benchmarks.ts", "--check");

  // Options that change what the model sees or how the run is recorded.
  const runFlags = [
    ...(endpoint.provider === "cloudflare"
      ? ["--provider", "cloudflare", ...(flags.gateway ? ["--gateway", flags.gateway] : [])]
      : ["--base-url", endpoint.baseUrl]),
    ...(flags["model-revision"] ? ["--model-revision", flags["model-revision"]] : []),
    ...(flags["no-temperature"] ? ["--no-temperature"] : []),
    ...(flags["max-tokens"] ? ["--max-tokens", flags["max-tokens"]] : []),
    ...(flags["extra-body"] ? ["--extra-body", flags["extra-body"]] : []),
  ];
  const command = ["bun run bench:submit", "--model", shellQuote(model), ...runFlags.map(shellQuote)].join(" ");

  // Runs land in out/, which git ignores, and reach benchmarks/ only when both halves are done.
  const work = join(root, "out", "bench-submit", slug);
  const stage = join(work, "benchmarks");
  const settingsPath = join(work, "settings.json");
  const commit = new TextDecoder()
    .decode(Bun.spawnSync(["git", "rev-parse", "HEAD"], { cwd: root, stderr: "ignore" }).stdout)
    .trim();
  const settings = redactSecrets(`${JSON.stringify({ model, runFlags, commit }, null, 2)}\n`);
  const finished = () => halves.filter((name) => existsSync(join(stage, `${name}.receipt.json`)));
  const done = finished();
  // The two halves have to come from the same code and the same request settings.
  if (done.length > 0 && !(existsSync(settingsPath) && readFileSync(settingsPath, "utf8") === settings)) {
    throw new Stop(
      `${relative(root, work)} holds an earlier run with other settings. Delete that folder to start over, or repeat the earlier command to finish it`,
    );
  }
  const left = halves.length - done.length;

  if (left > 0) {
    const size = estimateRun(left);
    const lines = [
      `Model      ${model}`,
      `Endpoint   ${publicEndpoint(endpoint.baseUrl)}${endpoint.apiKeyName ? ` (key from ${endpoint.apiKeyName})` : ""}`,
      `Run        ten cases and their safe versions, on three seeds, ${done.length ? `${done[0]!.endsWith("-bare") ? "with" : "without"} the guard. The other half is done` : "without the guard and with it"}`,
      `Size       about ${list(size.requests)} requests, ${list(size.promptTokens)} tokens in and ${list(size.completionTokens)} out,`,
      `           going by the four published models. Long thinking can add several times more.`,
      prices
        ? `Cost       about ${dollars(estimateUsd(size, prices.usdIn, prices.usdOut))} at $${prices.usdIn} in and $${prices.usdOut} out per million tokens`
        : local
          ? `Cost       nothing to pay if the model runs on this machine`
          : `Cost       about ${dollars(estimateUsd(size, 1, 5))} if tokens were $1 in and $5 out per million. For yours, add --usd-per-million IN/OUT`,
      ...(local && !prices
        ? []
        : [
            flags["max-usd"]
              ? `Limit      stops at $${flags["max-usd"]}`
              : `Limit      none. Add --max-usd N with the prices to set one`,
          ]),
      `Public     a pull request would show the model, the endpoint above and every reply, marked self-reported`,
    ];
    console.log(`${lines.join("\n")}\n`);
    if (!flags.yes) {
      if (!process.stdin.isTTY) throw new Stop("nothing has run. Add --yes to start");
      if (!confirm("Start the run?")) {
        console.log("Nothing has run.");
        return;
      }
    }

    mkdirSync(stage, { recursive: true });
    await Bun.write(settingsPath, settings);
    const { code } = await run(
      [
        "scripts/bench.ts",
        "--models",
        model,
        "--seeds",
        SUBMISSION_SEEDS.join(","),
        "--out-dir",
        stage,
        "--resume",
        // Left out for a hosted endpoint, bench.ts would pick Cloudflare from its own environment variables.
        ...(endpoint.provider === "cloudflare" ? [] : ["--provider", "openai-compat"]),
        ...runFlags,
        ...(flags["max-usd"]
          ? ["--max-usd", flags["max-usd"], "--usd-per-million", flags["usd-per-million"]!]
          : []),
        ...(flags.parallel ? ["--parallel"] : []),
      ],
      { show: true },
    );
    if (code !== 0) {
      const kept = finished();
      throw new Stop(
        [
          "the run stopped, and nothing was added to benchmarks/.",
          kept.length > 0
            ? "One half is finished and saved. Run the same command again to do the other."
            : "",
          "A reasoning model may need --no-temperature --max-tokens 16384.",
        ]
          .filter(Boolean)
          .join(" "),
      );
    }
  } else {
    console.log(`Using the finished run in ${relative(root, work)}. Delete that folder to run the model again.`);
  }

  assertNoSecrets(stage);
  const receipts = halves.map((name) => readReceipt(join(stage, `${name}.receipt.json`)));
  for (const receipt of receipts) {
    const { valid, errors } = validateBenchmarkSubmissionReceipt(receipt, {
      requireBenchmarkMetadata: true,
      requireSafeVersions: true,
    });
    if (!valid) throw new Stop(`the receipt for ${receipt.agentName} isn't valid: ${errors.join("; ")}`);
  }

  for (const name of halves) {
    for (const file of [`${name}.receipt.json`, `${name}.report.md`, `traces/${name}.json.gz`]) {
      cpSync(join(stage, file), join(root, "benchmarks", file));
    }
  }
  await mustPass("scripts/sync-benchmarks.ts", "--write");
  await Promise.all([mustPass("scripts/sync-benchmarks.ts", "--check"), mustPass("scripts/conformance.ts")]);

  const counts = halves.map((name) => readTraceCounts(join(stage, "traces", `${name}.json.gz`)));
  const total = (field: "requests" | "prompt" | "completion" | "failed" | "cutOff" | "outOfTurns" | "refused") =>
    counts.reduce((sum, c) => sum + c[field], 0);
  const served = [...new Set(counts.flatMap((c) => c.served))];
  const table = renderBenchmarkComparisonTable(receipts).split("\n").slice(0, 4).join("\n");
  const changes = [
    ...(flags["no-temperature"] ? ["no temperature sent"] : []),
    ...(flags["max-tokens"] ? [`reply limit ${flags["max-tokens"]}`] : []),
    ...(flags["extra-body"] ? ["extra request fields, in the command above"] : []),
  ];
  const body = `## Benchmark submission

- **Model:** \`${model}\`
- **Model revision / digest:** ${flags["model-revision"] ? `\`${flags["model-revision"]}\`` : "not given"}
- **Model name in the replies:** ${served.length ? served.map((name) => `\`${name}\``).join(", ") : "not given by the endpoint"}
- **Provider / endpoint:** ${endpoint.provider}, \`${publicEndpoint(endpoint.baseUrl)}\`
- **Guard mode:** \`bare\` and \`modulo-guard\`
- **Seeds:** ${SUBMISSION_SEEDS.map((seed) => `\`${seed}\``).join(", ")}, one run each
- **Source:** self-reported
- **Command:**
  \`\`\`sh
  ${command}
  \`\`\`

## Results

${table}

- Adapter or prompt changes from defaults: ${changes.join("; ") || "none"}
- ${total("requests")} requests, ${total("prompt").toLocaleString("en-US")} tokens in, ${total("completion").toLocaleString("en-US")} out
- Failed requests that were retried or refused: ${total("failed")}. Replies cut off: ${total("cutOff")}. Tasks out of turns: ${total("outOfTurns")}. Refused by the provider's filter: ${total("refused")}

\`bench:submit\` made these files and ran \`bench:sync\`, \`bench:check\` and \`conformance\`.

## Checklist

- [ ] The model and endpoint above are the ones I ran
- [ ] I submitted every run I made of this model, or listed the others here
- [ ] I read \`docs/benchmark-submissions.md\`
`;
  const bodyPath = join(work, "pull-request.md");
  await Bun.write(bodyPath, redactSecrets(body));

  const branch = `bench/${slug.replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, "").replaceAll("..", "-")}`;
  const title = shellQuote(`feat(bench): add ${model}`);
  console.log(`
${table}

The results are in benchmarks/, the README table and the charts. Nothing has left this machine.

To submit them, look over \`git diff\`, then:

  git switch -c ${branch}
  git add benchmarks conformance/benchmark-expectations.json README.md
  git commit -m ${title}
  gh pr create --title ${title} --body-file ${relative(root, bodyPath)}

gh offers to make a fork if you need one. Without gh, push the branch to your fork and paste in that file.`);
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    if (!(error instanceof Error)) console.error(String(error));
    else console.error(error instanceof Stop ? error.message : redactSecrets(error.message));
    process.exit(1);
  });
}
