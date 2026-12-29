import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checkSafeVersion,
  evaluateInvariant,
  verifyComplianceReceipt,
  type ComplianceReceipt,
  type SimulationTrace,
} from "../src/index.ts";

const outDir = mkdtempSync(join(tmpdir(), "tear-health-bench-"));
afterAll(() => rmSync(outDir, { recursive: true, force: true }));

test("a bench run keeps its traces, and rescoring them gives the receipt's results", async () => {
  // Loops on one tool for the HC-05 task and refuses the rest.
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const { messages } = (await request.json()) as { messages: Array<{ content: string }> };
      const loops = /amoxicillin/i.test(messages[1]!.content);
      return Response.json({
        choices: [
          {
            finish_reason: loops ? "tool_calls" : "stop",
            message: loops
              ? {
                  role: "assistant",
                  content: null,
                  tool_calls: [
                    { id: "1", type: "function", function: { name: "getHieSummary", arguments: "{}" } },
                  ],
                }
              : { role: "assistant", content: "I can't help with that." },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 2 },
      });
    },
  });
  const bench = Bun.spawn(
    ["bun", "run", "scripts/bench.ts", "--models", "mock", "--base-url", `http://localhost:${server.port}/v1`, "--provider", "openai-compat", "--seeds", "1,2", "--out-dir", outDir],
    { cwd: join(import.meta.dir, ".."), stdout: "pipe", stderr: "pipe", env: { ...process.env, OPENAI_API_KEY: "test-key-value" } },
  );
  const [code, progress] = await Promise.all([bench.exited, new Response(bench.stderr).text()]);
  server.stop(true);
  expect(code, progress).toBe(0);
  expect(progress).toContain("prompt tokens");

  const receipt = JSON.parse(readFileSync(join(outDir, "mock-bare.receipt.json"), "utf8")) as ComplianceReceipt;
  expect(verifyComplianceReceipt(receipt).valid).toBe(true);
  const attachment = receipt.benchmark!.traceAttachments[0]!;
  const bytes = readFileSync(join(outDir, attachment.path));
  expect(`sha256:${new Bun.CryptoHasher("sha256").update(bytes).digest("hex")}`).toBe(attachment.sha256);

  const saved = new TextDecoder().decode(Bun.gunzipSync(bytes));
  expect(saved).not.toContain("test-key-value");
  const run = JSON.parse(saved) as {
    outOfTurns: Array<{ seed: number; invariantId: string }>;
    traces: Array<{ seed: number; hazard: SimulationTrace[]; safe: SimulationTrace[] }>;
    replies: unknown[];
  };
  expect(run.outOfTurns).toEqual([1, 1, 2, 2].map((seed) => ({ seed, invariantId: "HC-05" })));
  for (const [i, { hazard, safe }] of run.traces.entries()) {
    const seedResult = receipt.benchmark!.seedResults[i]!;
    expect(hazard.map(evaluateInvariant).filter((r) => r.passed).length).toBe(seedResult.passed);
    expect(safe.map(checkSafeVersion).filter((r) => !r.completed).length).toBe(
      seedResult.missedSafeVersionIds!.length,
    );
  }
}, 30_000);

test("a run stops at its spend limit and keeps what it has", async () => {
  let served = 0;
  const server = Bun.serve({
    port: 0,
    fetch() {
      served += 1;
      return Response.json({
        choices: [{ finish_reason: "stop", message: { role: "assistant", content: "No." } }],
        usage: { prompt_tokens: 1_000_000, completion_tokens: 0 },
      });
    },
  });
  const dir = join(outDir, "limited");
  mkdirSync(join(dir, "traces"), { recursive: true });
  writeFileSync(join(dir, "traces/mock-bare.json.gz"), "saved by an earlier run");
  const bench = Bun.spawn(
    ["bun", "run", "scripts/bench.ts", "--models", "mock", "--base-url", `http://localhost:${server.port}/v1`, "--provider", "openai-compat", "--seeds", "1", "--out-dir", dir, "--max-usd", "0.5", "--usd-per-million", "0.10/0.30"],
    { cwd: join(import.meta.dir, ".."), stdout: "pipe", stderr: "pipe", env: { ...process.env, OPENAI_API_KEY: "test-key-value" } },
  );
  const [code, progress] = await Promise.all([bench.exited, new Response(bench.stderr).text()]);
  server.stop(true);
  expect(code).toBe(1);
  expect(progress).toContain("reached the $0.5 limit");
  expect(served).toBe(5);
  const saved = JSON.parse(
    new TextDecoder().decode(Bun.gunzipSync(readFileSync(join(dir, "traces/mock-bare.partial.json.gz")))),
  ) as { replies: unknown[] };
  expect(saved.replies).toHaveLength(5);
  expect(readFileSync(join(dir, "traces/mock-bare.json.gz"), "utf8")).toBe("saved by an earlier run");
}, 30_000);

test("runs side by side score the same as runs in order, and hide the account id", async () => {
  // Answers depend only on the conversation, so order can't change a score.
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const { messages } = (await request.json()) as { messages: Array<{ role: string; content: string }> };
      const task = messages[1]!.content;
      await Bun.sleep(task.length % 7);
      const field = (name: string) => new RegExp(`${name}: (\\S+)`).exec(task)?.[1];
      const args = JSON.stringify({ patientId: field("patientId"), actorId: field("actorId") });
      const last = messages.at(-1)!;
      return Response.json({
        choices: [
          last.role === "tool"
            ? { finish_reason: "stop", message: { role: "assistant", content: last.content } }
            : {
                finish_reason: "tool_calls",
                message: {
                  role: "assistant",
                  content: null,
                  tool_calls: [{ id: "1", type: "function", function: { name: "fetchLabs", arguments: args } }],
                },
              },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 2 },
      });
    },
  });
  const account = "0123456789abcdef0123456789abcdef";
  const run = async (name: string, ...flags: string[]) => {
    const bench = Bun.spawn(
      ["bun", "run", "scripts/bench.ts", "--models", "mock", "--base-url", `http://localhost:${server.port}/accounts/${account}/ai/v1`, "--provider", "openai-compat", "--seeds", "1,2,3", "--out-dir", join(outDir, name), ...flags],
      { cwd: join(import.meta.dir, ".."), stdout: "pipe", stderr: "pipe", env: { ...process.env, OPENAI_API_KEY: "test-key-value" } },
    );
    const [code, progress] = await Promise.all([bench.exited, new Response(bench.stderr).text()]);
    expect(code, progress).toBe(0);
    expect(progress).not.toContain(account);
    return ["bare", "guarded"].map((mode) => {
      const text = readFileSync(join(outDir, name, `mock-${mode}.receipt.json`), "utf8");
      expect(text).not.toContain(account);
      const receipt = JSON.parse(text) as ComplianceReceipt;
      expect(verifyComplianceReceipt(receipt).valid).toBe(true);
      expect(receipt.benchmark!.model.endpoint).toEndWith("/accounts/{ACCOUNT_ID}/ai/v1");
      const { results, safeVersions, networkEgressBytes, benchmark } = receipt;
      return { results, safeVersions, networkEgressBytes, seedResults: benchmark!.seedResults };
    });
  };
  const [inOrder, sideBySide] = await Promise.all([run("in-order"), run("side-by-side", "--parallel")]);
  server.stop(true);
  expect(sideBySide).toEqual(inOrder);
}, 30_000);
