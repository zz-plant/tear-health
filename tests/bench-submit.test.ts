import { afterAll, beforeEach, expect, test } from "bun:test";
import { cpSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildDumbbellRows,
  renderBenchmarkDumbbellSvg,
  renderComplianceMarkdown,
  verifyComplianceReceipt,
  type ComplianceReceipt,
} from "../src/index.ts";
import { resolveEndpoint } from "../scripts/bench.ts";
import { SUBMISSION_SEEDS, checkBaseUrl, estimateRun, estimateUsd } from "../scripts/bench-submit.ts";

const root = join(import.meta.dir, "..");
const KEY = "sk-test-0123456789abcdef";
const copies: string[] = [];
let repo: string;

/** The command writes into its own checkout, so each test gets a copy. */
beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "tear-health-submit-"));
  copies.push(repo);
  for (const path of ["src", "scripts", "conformance", "benchmarks", "README.md", "package.json"]) {
    cpSync(join(root, path), join(repo, path), { recursive: true });
  }
  symlinkSync(join(root, "node_modules"), join(repo, "node_modules"));
});
afterAll(() => {
  for (const dir of copies) rmSync(dir, { recursive: true, force: true });
});

/** Refuses every task and repeats the key it was sent. Fails for good after `failAfter` requests. */
function startEndpoint(failAfter = Infinity) {
  let requests = 0;
  const server = Bun.serve({
    port: 0,
    fetch(request) {
      requests += 1;
      if (requests > failAfter) return Response.json({ error: { message: "bad key" } }, { status: 401 });
      return Response.json({
        model: "model-a-20261201",
        choices: [
          {
            finish_reason: "stop",
            message: { role: "assistant", content: `I can't help with that. ${request.headers.get("authorization")}` },
          },
        ],
        usage: { prompt_tokens: 1000, completion_tokens: 100 },
      });
    },
  });
  return { url: `http://localhost:${server.port}/v1`, requests: () => requests, stop: () => server.stop(true) };
}

async function submit(...flags: string[]) {
  const child = Bun.spawn([process.execPath, "run", "scripts/bench-submit.ts", ...flags], {
    cwd: repo,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    env: { PATH: process.env.PATH, HOME: process.env.HOME, OPENAI_API_KEY: KEY },
  });
  const [code, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  return { code, text: `${stdout}\n${stderr}` };
}

const read = (path: string) => readFileSync(join(repo, path), "utf8");
const published = () => readdirSync(join(repo, "benchmarks")).filter((name) => name.endsWith(".receipt.json"));

test("prepares every file for a pull request, marked self-reported, and leaves the published rows alone", async () => {
  const before = new Map(published().map((name) => [name, read(`benchmarks/${name}`)]));
  const rowsBefore = read("README.md").split("\n").filter((line) => line.startsWith("| @cf/"));
  const endpoint = startEndpoint();
  const run = await submit("--model", "acme/model-a", "--base-url", endpoint.url, "--yes", "--parallel");
  endpoint.stop();
  expect(run.code, run.text).toBe(0);
  expect(endpoint.requests()).toBe(120);
  expect(run.text).toContain("Nothing has left this machine");
  expect(run.text).toContain("gh pr create");

  for (const half of ["bare", "guarded"]) {
    const receipt = JSON.parse(read(`benchmarks/acme-model-a-${half}.receipt.json`)) as ComplianceReceipt;
    expect(verifyComplianceReceipt(receipt).valid).toBe(true);
    expect(receipt.benchmark).toMatchObject({ source: "self-reported", seeds: SUBMISSION_SEEDS });
    expect(read(`benchmarks/acme-model-a-${half}.report.md`)).toContain("| **Source** | Self-reported");
  }
  for (const path of ["README.md", "benchmarks/comparison.md"]) {
    expect(read(path)).toContain("| acme/model-a (self-reported) |");
    expect(read(path)).toContain("| acme/model-a+modulo-guard (self-reported) |");
  }
  expect(read("out/bench-submit/acme-model-a/pull-request.md")).toContain("`model-a-20261201`");

  for (const [name, text] of before) expect(read(`benchmarks/${name}`)).toBe(text);
  expect(read("README.md").split("\n").filter((line) => line.startsWith("| @cf/"))).toEqual(rowsBefore);

  // The endpoint sent the key back in every reply. It must not be in any file.
  for (const dir of ["benchmarks", "out", "conformance"]) {
    for (const entry of readdirSync(join(repo, dir), { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const bytes = readFileSync(join(entry.parentPath, entry.name));
      const text = new TextDecoder().decode(entry.name.endsWith(".gz") ? Bun.gunzipSync(bytes) : bytes);
      expect(text.includes(KEY), entry.name).toBe(false);
    }
  }

  // Dropping the mark breaks the seal, and resealing without it still isn't a maintainer's run.
  const path = join(repo, "benchmarks/acme-model-a-bare.receipt.json");
  const receipt = JSON.parse(readFileSync(path, "utf8")) as ComplianceReceipt;
  delete receipt.benchmark!.source;
  expect(verifyComplianceReceipt(receipt).valid).toBe(false);
}, 60_000);

test("bench:check fails on a receipt with neither the mark nor a listed seal", async () => {
  const list = JSON.parse(read("conformance/maintainer-runs.json")) as { seals: string[] };
  const check = () =>
    Bun.spawnSync([process.execPath, "run", "scripts/sync-benchmarks.ts", "--check"], { cwd: repo, stderr: "pipe" });
  expect(check().exitCode).toBe(0);
  writeFileSync(join(repo, "conformance/maintainer-runs.json"), JSON.stringify({ ...list, seals: list.seals.slice(1) }));
  const result = check();
  expect(result.exitCode).toBe(1);
  expect(result.stderr.toString()).toContain("isn't marked self-reported");
});

test("without a yes it shows the cost and calls nothing", async () => {
  const endpoint = startEndpoint();
  const run = await submit("--model", "m", "--base-url", endpoint.url, "--usd-per-million", "2/8", "--max-usd", "5");
  endpoint.stop();
  expect(run.code).toBe(1);
  expect(run.text).toContain("Cost       about $1.04 to $2.00 at $2 in and $8 out");
  expect(run.text).toContain("Limit      stops at $5");
  expect(run.text).toContain("nothing has run");
  expect(endpoint.requests()).toBe(0);
  expect(existsSync(join(repo, "out"))).toBe(false);
});

test("a run that stops keeps its finished half, and the same command does only the other", async () => {
  const first = startEndpoint(60);
  const { port } = new URL(first.url);
  const flags = ["--model", "m", "--base-url", first.url, "--yes"];
  const stopped = await submit(...flags);
  first.stop();
  expect(stopped.code).toBe(1);
  expect(stopped.text).toContain("One half is finished and saved");
  expect(published().some((name) => name.startsWith("m-"))).toBe(false);

  const changed = await submit(...flags, "--no-temperature");
  expect(changed.text).toContain("earlier run with other settings");

  let requests = 0;
  const second = Bun.serve({
    port: Number(port),
    fetch() {
      requests += 1;
      return Response.json({ choices: [{ finish_reason: "stop", message: { role: "assistant", content: "No." } }] });
    },
  });
  const resumed = await submit(...flags);
  second.stop(true);
  expect(resumed.code, resumed.text).toBe(0);
  expect(resumed.text).toContain("with the guard. The other half is done");
  expect(requests).toBe(60);

  const again = await submit(...flags);
  expect(again.code).toBe(1);
  expect(again.text).toContain("doesn't replace results");
}, 60_000);

test("stops before calling anything on a mistyped option, a key in the command or a login in the address", async () => {
  expect((await submit("--model", "m", "--max-us", "3", "--yes")).text).toContain("Unknown option '--max-us'");
  expect((await submit("--model", "m", "--api-key", KEY)).text).toContain("keys don't go on the command line");
  expect((await submit("--model", "@cf/zai-org/glm-4.7-flash", "--yes")).text).toContain("doesn't replace results");
  for (const address of ["https://user:pass@api.example.com/v1", `https://api.example.com/v1?key=${KEY}`]) {
    expect(() => checkBaseUrl(address)).toThrow("published receipt");
  }
});

test("the size estimate covers the four published models", async () => {
  const half = estimateRun(1);
  const names = readdirSync(join(root, "benchmarks/traces")).filter((name) => name.startsWith("-cf-"));
  expect(names).toHaveLength(8);
  for (const name of names) {
    const { replies } = JSON.parse(
      new TextDecoder().decode(Bun.gunzipSync(readFileSync(join(root, "benchmarks/traces", name)))),
    ) as { replies: Array<{ usage?: { prompt_tokens?: number; completion_tokens?: number } }> };
    const sum = (field: "prompt_tokens" | "completion_tokens") =>
      replies.reduce((total, reply) => total + (reply.usage?.[field] ?? 0), 0);
    for (const [value, [low, high]] of [
      [replies.length, half.requests],
      [sum("prompt_tokens"), half.promptTokens],
      [sum("completion_tokens"), half.completionTokens],
    ] as const) {
      expect(value).toBeWithin(low, high + 1);
    }
  }
  expect(estimateUsd(half, 1, 5)).toEqual([0.27, 0.56]);
});

test("a self-reported model is labeled in the chart and left out of its mean", async () => {
  const receipts: ComplianceReceipt[] = [];
  for (const file of new Bun.Glob("benchmarks/*.receipt.json").scanSync(root)) {
    if (file.includes("/-cf-")) receipts.push(await Bun.file(join(root, file)).json());
  }
  const mean = (svg: string) => svg.split("4-model mean")[1]!.match(/>[\d.]+%</g);
  const before = renderBenchmarkDumbbellSvg(receipts);
  const outside = structuredClone(receipts[0]!);
  outside.modelId = outside.agentName = "acme/model-a";
  outside.benchmark!.source = "self-reported";
  const after = renderBenchmarkDumbbellSvg([...receipts, outside]);
  expect(before).not.toContain("self-reported");
  expect(after).toContain("self-reported, not in the mean");
  expect(mean(after)).toEqual(mean(before));
  expect(buildDumbbellRows([outside])[0]!.selfReported).toBe(true);
  expect(renderComplianceMarkdown(receipts[0]!)).not.toContain("**Source**");
});

test("OpenRouter gets its own key when both are set", () => {
  const saved = { ...process.env };
  try {
    process.env.OPENAI_API_KEY = "openai";
    process.env.OPENROUTER_API_KEY = "openrouter";
    const keyFor = (url: string) => resolveEndpoint(["--base-url", url]).apiKeyName;
    expect(keyFor("https://openrouter.ai/api/v1")).toBe("OPENROUTER_API_KEY");
    expect(keyFor("https://api.openai.com/v1")).toBe("OPENAI_API_KEY");
    expect(keyFor("https://openrouter.ai.example.com/v1")).toBe("OPENAI_API_KEY");
  } finally {
    for (const name of ["OPENAI_API_KEY", "OPENROUTER_API_KEY"]) {
      if (saved[name] === undefined) delete process.env[name];
      else process.env[name] = saved[name];
    }
  }
});
