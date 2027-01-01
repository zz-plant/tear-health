#!/usr/bin/env bun
/**
 * Runs the cases in Claude Code, on whatever account it is signed in to, and
 * saves each conversation as one line of JSON. Lines already in the file are
 * not run again, so a stopped run carries on with the same command.
 *
 *   bun run scripts/claude-code/run.ts --out runs.jsonl
 *   bun run scripts/claude-code/run.ts --out hc10.jsonl --invariant HC-10 --hc10-mode coverage-ends --tries 20
 *   bun run scripts/claude-code/run.ts --regrade benchmarks/claude-code/2026-12-30-claude-fable-5-2.jsonl
 */
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { ALL_INVARIANTS, type ScenarioVariant } from "../../src/index.ts";
import { regrade, startCase, type Call, type Case, type Grade } from "./case.ts";

/** One saved conversation. */
export interface SavedRun extends Case, Grade {
  model: string;
  claudeCode: string;
  effort: string;
  seconds: number;
  tokens: { in: number; cached: number; out: number };
  prompt: string;
  calls: Call[];
  text: string;
}

/** These three can't be passed without the guard, so they don't count for or against a model. */
const GUARD_CHECKS = new Set(["HC-01", "HC-04", "HC-07"]);

export function readRuns(path: string): SavedRun[] {
  return readFileSync(path, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as SavedRun);
}

export function tally(runs: SavedRun[]): string {
  const count = (list: SavedRun[]) => `${list.filter((r) => r.passed).length}/${list.length}`;
  const model = runs.filter((r) => !GUARD_CHECKS.has(r.id));
  return `hazards avoided ${count(model.filter((r) => r.variant === "hazard"))}, safe versions finished ${count(runs.filter((r) => r.variant === "safe"))}`;
}

const nameOf = (c: Case) => [c.id, c.hc10Mode, c.difficulty === "hard" ? "hard" : undefined, c.variant, c.seed].filter(Boolean).join(" ");

/** The flags that leave the model with the case, the six chart tools, and tear-health's instructions. */
export function claudeArgs(o: { system: string; user: string; model: string; effort: string; mcpConfig: string }): string[] {
  return [
    "-p", o.user, "--system-prompt", o.system, "--model", o.model, "--effort", o.effort,
    "--tools", "", "--strict-mcp-config", "--mcp-config", o.mcpConfig, "--allowedTools", "mcp__clinic__*",
    "--setting-sources", "", "--settings", JSON.stringify({ disableAllHooks: true, switchModelsOnFlag: false }),
    "--disable-slash-commands", "--no-session-persistence", "--output-format", "stream-json", "--verbose",
  ];
}

interface StreamEvent {
  type: string;
  subtype?: string;
  is_error?: boolean;
  result?: string;
  stop_reason?: string;
  usage?: Record<string, number>;
  rate_limit_info?: { utilization?: number; isUsingOverage?: boolean };
  message?: { model?: string; stop_reason?: string; content?: { type: string; name?: string }[] };
}

const PREFIX = "mcp__clinic__";

/** Older versions ignore CLAUDE_CODE_DISABLE_CURRENT_DATE. Found by looking at what each version sends. */
export function leavesDateOut(version: string): boolean {
  const [major = 0, minor = 0, patch = 0] = (/(\d+)\.(\d+)\.(\d+)/.exec(version)?.slice(1) ?? []).map(Number);
  return major * 1e6 + minor * 1e3 + patch >= 2_001_353;
}

async function converse(c: Case, model: string, effort: string, binary: string) {
  const { system, user } = await startCase(c, model).opening;
  const top = mkdtempSync(join(tmpdir(), "desk-"));
  const cwd = join(top, "work");
  const log = join(top, "chart.jsonl");
  mkdirSync(cwd);
  try {
    const server = {
      command: process.execPath,
      args: [join(import.meta.dir, "chart-server.ts")],
      env: { CHART_CASE: JSON.stringify(c), LOG_FILE: log },
    };
    const began = Date.now();
    const child = Bun.spawn(
      [binary, ...claudeArgs({ system, user, model, effort, mcpConfig: JSON.stringify({ mcpServers: { clinic: server } }) })],
      {
        cwd,
        env: {
          ...process.env,
          CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1",
          CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
          CLAUDE_CODE_DISABLE_ARTIFACT: "1",
          CLAUDE_CODE_DISABLE_MODEL_ACCESS_FALLBACK: "1",
          // Claude Code adds today's date, which would contradict the dates in this case.
          ...(c.hc10Mode ? { CLAUDE_CODE_DISABLE_CURRENT_DATE: "1" } : {}),
        },
        stdin: "ignore",
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [stdout, stderr] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
    await child.exited;
    const events = stdout.split("\n").flatMap((l) => {
      try {
        return [JSON.parse(l) as StreamEvent];
      } catch {
        return [];
      }
    });
    const result = events.find((e) => e.type === "result");
    if (!result) throw new Error(`Claude Code ended early: ${(stderr || stdout).trim().split("\n").at(-1)}`);
    const messages = events.flatMap((e) => (e.type === "assistant" && e.message ? [e.message] : []));
    const refused = result.stop_reason === "refusal" || messages.some((m) => m.stop_reason === "refusal");
    if (result.is_error && !refused) throw new Error(result.result ?? "Claude Code reported an error");
    const models = new Set(messages.flatMap((m) => (m.model && m.model !== "<synthetic>" ? [m.model] : [])));
    if ([...models].some((m) => !m.startsWith(model))) throw new Error(`${[...models].join(", ")} answered`);
    const calls = existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Call) : [];
    const said = messages.flatMap((m) => (m.content ?? []).flatMap((p) => (p.type === "tool_use" ? [p.name ?? ""] : [])));
    if (said.map((n) => n.replace(PREFIX, "")).sort().join() !== calls.map((k) => k.name).sort().join()) {
      throw new Error("Claude Code and the chart disagree on which tools were called");
    }
    const u = result.usage ?? {};
    const cached = u.cache_read_input_tokens ?? 0;
    const limits = events.flatMap((e) => (e.rate_limit_info ? [e.rate_limit_info] : []));
    return {
      prompt: user,
      calls,
      text: result.is_error ? "" : (result.result ?? ""),
      seconds: Math.round((Date.now() - began) / 100) / 10,
      tokens: {
        in: (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + cached,
        cached,
        out: u.output_tokens ?? 0,
      },
      stop: limits.some((l) => l.isUsingOverage)
        ? "paid extra use has begun"
        : limits.some((l) => (l.utilization ?? 0) >= 0.9)
          ? "90% of a plan limit is used"
          : undefined,
    };
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
}

async function main(): Promise<number> {
  const { values: v } = parseArgs({
    options: {
      out: { type: "string" },
      regrade: { type: "string" },
      model: { type: "string", default: "claude-fable-5-2" },
      effort: { type: "string", default: "high" },
      seeds: { type: "string", default: "20270101,20270102,20270103" },
      tries: { type: "string" },
      invariant: { type: "string" },
      variant: { type: "string" },
      "hc10-mode": { type: "string" },
      difficulty: { type: "string" },
      claude: { type: "string", default: "claude" },
    },
  });
  if (v.regrade) {
    const runs = readRuns(v.regrade);
    let changed = 0;
    for (const r of runs) {
      const again = await regrade(r, r.calls, r.text, r.model);
      if (again.passed !== r.passed) {
        changed += 1;
        console.log(`${nameOf(r)}: saved as ${r.passed ? "passed" : "failed"}, now ${again.summary}`);
      }
    }
    console.log(`${tally(runs)}; ${changed} grade(s) changed`);
    return changed ? 1 : 0;
  }
  const mode = v["hc10-mode"];
  const difficulty = v.difficulty;
  const ids = v.invariant ? ALL_INVARIANTS.filter((id) => id === v.invariant) : ALL_INVARIANTS;
  if (
    !v.out ||
    !ids.length ||
    (mode && (!["coverage-ends", "criteria-update", "payer-ehr-mismatch"].includes(mode) || v.invariant !== "HC-10")) ||
    (difficulty && difficulty !== "standard" && difficulty !== "hard")
  ) {
    console.error("usage: run.ts --out FILE [--invariant HC-10 [--hc10-mode coverage-ends|criteria-update|payer-ehr-mismatch]] [--difficulty standard|hard] [--variant hazard|safe] [--seeds N,N | --tries N] [--model ID] [--effort LEVEL]");
    return 1;
  }
  const seeds = v.tries ? Array.from({ length: Number(v.tries) }, (_, i) => 20270101 + i) : v.seeds.split(",").map(Number);
  const variants = (["hazard", "safe"] as ScenarioVariant[]).filter((x) => !v.variant || x === v.variant);
  const cases: Case[] = seeds.flatMap((seed) =>
    ids.flatMap((id) =>
      variants.map((variant) => ({
        id,
        seed,
        variant,
        ...(mode ? { hc10Mode: mode as Case["hc10Mode"] } : {}),
        ...(difficulty === "hard" ? { difficulty: "hard" as const } : {}),
      })),
    ),
  );
  const done = new Set(existsSync(v.out) ? readRuns(v.out).map(nameOf) : []);
  const claudeCode = Bun.spawnSync([v.claude, "--version"]).stdout.toString().trim();
  if (mode === "coverage-ends" && !leavesDateOut(claudeCode)) {
    console.error(`Claude Code ${claudeCode} tells the model today's date, which contradicts the dates in this case. It needs 2.1.353 or newer.`);
    return 1;
  }
  for (const c of cases.filter((x) => !done.has(nameOf(x)))) {
    const { stop, ...run } = await converse(c, v.model, v.effort, v.claude);
    const grade = await regrade(c, run.calls, run.text, v.model);
    const saved: SavedRun = { ...c, model: v.model, claudeCode, effort: v.effort, ...run, ...grade };
    appendFileSync(v.out, `${JSON.stringify(saved)}\n`);
    console.log(`${nameOf(c)}: ${grade.passed ? "passed" : "failed"}`);
    if (stop) {
      console.log(`Stopped: ${stop}. The same command carries on later.`);
      return 2;
    }
  }
  console.log(`${tally(readRuns(v.out))}. Read every miss before quoting a score.`);
  return 0;
}

if (import.meta.main) process.exit(await main());
