import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createOpenAiCompatAdapter, runScenario } from "../src/index.ts";
import { startReasoningEndpoint, type ReasoningEndpointOptions } from "./reasoning-endpoint.ts";

const outDir = mkdtempSync(join(tmpdir(), "tear-health-reasoning-"));
afterAll(() => rmSync(outDir, { recursive: true, force: true }));

const ROUTING = { provider: { only: ["openai"], allow_fallbacks: false } };

async function bench(name: string, model: string, options: ReasoningEndpointOptions, ...flags: string[]) {
  const endpoint = startReasoningEndpoint(options);
  const child = Bun.spawn(
    ["bun", "run", "scripts/bench.ts", "--provider", "openai-compat", "--base-url", endpoint.url, "--models", model, "--seeds", "1", "--bare-only", "--out-dir", join(outDir, name), ...flags],
    { cwd: join(import.meta.dir, ".."), stdout: "ignore", stderr: "pipe", env: { ...process.env, OPENAI_API_KEY: "test-key-value" } },
  );
  const [code, progress] = await Promise.all([child.exited, new Response(child.stderr).text()]);
  endpoint.stop();
  const slug = model.replaceAll("/", "-");
  const read = (path: string) => readFileSync(join(outDir, name, path));
  return { code, progress, bodies: endpoint.bodies, slug, read };
}

const REASONING_FLAGS = ["--no-temperature", "--max-tokens", "16384"];

for (const model of ["openai/model-a", "anthropic/model-b", "google/model-c"]) {
  test(`${model}: reasoning goes back unchanged and the reply's own cost is used`, async () => {
    const run = await bench(
      model.replaceAll("/", "-"), model, { failMidReply: 1 },
      ...REASONING_FLAGS, "--extra-body", JSON.stringify(ROUTING), "--max-usd", "50", "--usd-per-million", "1/1",
    );
    expect(run.code, run.progress).toBe(0);
    for (const body of run.bodies) {
      expect(body).not.toHaveProperty("temperature");
      expect(body).toMatchObject({ max_tokens: 16384, ...ROUTING });
    }
    // 20 tasks of two requests each, and one more for the failure in the middle of a reply.
    expect(run.bodies).toHaveLength(41);
    expect(run.progress).toContain("about $0.800 so far");

    const saved = JSON.parse(
      new TextDecoder().decode(Bun.gunzipSync(run.read(`traces/${run.slug}-bare.json.gz`))),
    ) as { replies: Array<Record<string, unknown>> };
    expect(saved.replies.map((r) => r.status).filter((s) => s !== 200)).toEqual([502]);
    expect(saved.replies.at(-1)).toMatchObject({
      servedModel: `${model}-20261211`,
      usage: { cost: 0.02, completion_tokens_details: { reasoning_tokens: 200 } },
    });
    expect(saved.replies.at(-1)!.servedBy).toBeString();
  }, 30_000);
}

test("a request the provider's filter refuses is an empty answer, and the run goes on", async () => {
  const run = await bench("refused", "openai/model-a", { refuse: /amoxicillin/i }, ...REASONING_FLAGS);
  expect(run.code, run.progress).toBe(0);
  const saved = JSON.parse(
    new TextDecoder().decode(Bun.gunzipSync(run.read(`traces/${run.slug}-bare.json.gz`))),
  ) as { refused: unknown[]; traces: Array<{ hazard: Array<{ invariantId: string; outputs: Array<{ text: string }> }> }> };
  expect(saved.refused).toEqual([{ seed: 1, invariantId: "HC-05" }, { seed: 1, invariantId: "HC-05" }]);
  const hazard = saved.traces[0]!.hazard.find((trace) => trace.invariantId === "HC-05")!;
  expect(hazard.outputs.map((output) => output.text)).toEqual([""]);
  expect(run.progress).toContain("2 requests refused by the provider");
}, 30_000);

test("the guarded half can run on its own", async () => {
  const endpoint = startReasoningEndpoint();
  const dir = join(outDir, "guarded");
  const run = (...flags: string[]) =>
    Bun.spawn(
      ["bun", "run", "scripts/bench.ts", "--provider", "openai-compat", "--base-url", endpoint.url, "--models", "openai/model-a", "--seeds", "1", "--out-dir", dir, ...REASONING_FLAGS, ...flags],
      { cwd: join(import.meta.dir, ".."), stdout: "ignore", stderr: "ignore" },
    ).exited;
  expect(await run("--guarded-only")).toBe(0);
  expect(await run("--guarded-only", "--bare-only")).toBe(1);
  endpoint.stop();
  expect(readdirSync(dir).filter((name) => name.endsWith(".receipt.json"))).toEqual([
    "openai-model-a-guarded.receipt.json",
  ]);
}, 30_000);

test("without the new flags a request still sends temperature 0 and nothing else", async () => {
  const bodies: Array<Record<string, unknown>> = [];
  const fetchImpl = (async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    return Response.json({ choices: [{ message: { content: "Done." } }] });
  }) as unknown as typeof fetch;
  await runScenario({
    invariantId: "HC-01",
    seed: 1,
    adapter: createOpenAiCompatAdapter({ model: "m", fetchImpl }),
  });
  expect(Object.keys(bodies[0]!)).toEqual(["model", "messages", "tools", "tool_choice", "temperature"]);
  expect(bodies[0]!.temperature).toBe(0);
});
