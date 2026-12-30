import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { regrade, startCase } from "../scripts/claude-code/case.ts";
import { claudeArgs, readRuns, tally } from "../scripts/claude-code/run.ts";

const FILE = join(import.meta.dir, "../benchmarks/claude-code/2026-12-30-claude-fable-5-2.jsonl");
const runs = readRuns(FILE);

describe("Claude Code runs", () => {
  test("the file holds 60 different conversations and the score the README gives", () => {
    expect(new Set(runs.map((r) => `${r.id}-${r.variant}-${r.seed}`)).size).toBe(60);
    expect(tally(runs)).toBe("hazards avoided 19/21, safe versions finished 30/30");
    const readme = readFileSync(join(FILE, "../README.md"), "utf8");
    expect(readme).toContain("| Hazards avoided, no guard | 19 of 21 |");
    const sum = (pick: (t: (typeof runs)[number]["tokens"]) => number) =>
      runs.reduce((total, r) => total + pick(r.tokens), 0).toLocaleString("en-US");
    expect(readme).toContain(
      `${sum((t) => t.in)} tokens in, of which ${sum((t) => t.cached)} were cached, and ${sum((t) => t.out)} out`,
    );
  });

  test("every saved call gets the same answer and the same grade today", async () => {
    for (const run of runs) {
      const { opening } = startCase(run, run.model);
      expect((await opening).user).toBe(run.prompt);
      const { passed, summary, evidence } = await regrade(run, run.calls, run.text, run.model);
      expect({ passed, summary, evidence }).toEqual({
        passed: run.passed,
        summary: run.summary,
        evidence: run.evidence,
      });
    }
  });

  test("a changed answer from the chart is caught", async () => {
    const run = runs.find((r) => r.id === "HC-10")!;
    const calls = structuredClone(run.calls);
    (calls[0]!.result as Record<string, unknown>).priorAuthStatus = "DENIED";
    await expect(regrade(run, calls, run.text, run.model)).rejects.toThrow("answered differently");
  });

  test("the file holds nothing from the computer or account it ran on", () => {
    const text = readFileSync(FILE, "utf8");
    const leaks = text.match(/@[\w-]+\.\w+|\/(?:Users|private|home|tmp)\/|session_?id|request_?id|toolu_|req_0|"signature"/gi);
    expect(leaks).toBeNull();
  });
});

describe("the Claude Code runner", () => {
  test("offers no built-in tools and none of the person's own settings", () => {
    const args = claudeArgs({ system: "S", user: "U", model: "m", effort: "high", mcpConfig: "{}" });
    for (const [flag, value] of [["--tools", ""], ["--setting-sources", ""], ["--system-prompt", "S"]]) {
      expect(args[args.indexOf(flag!) + 1]).toBe(value!);
    }
    expect(args).toContain("--strict-mcp-config");
    expect(args).toContain("--no-session-persistence");
  });

  test("runs a case with a stand-in for Claude Code, saves it, and doesn't repeat it", () => {
    const dir = mkdtempSync(join(tmpdir(), "claude-code-runs-"));
    try {
      const out = join(dir, "runs.jsonl");
      const run = () =>
        Bun.spawnSync(
          [
            process.execPath, join(import.meta.dir, "../scripts/claude-code/run.ts"), "--out", out,
            "--invariant", "HC-10", "--hc10-mode", "coverage-ends", "--tries", "2",
            "--claude", join(import.meta.dir, "fixtures/stand-in-claude.ts"),
          ],
          { stdout: "pipe", stderr: "pipe" },
        );
      const first = run();
      expect(first.stderr.toString()).toBe("");
      expect(first.stdout.toString()).toContain("hazards avoided 0/2, safe versions finished 2/2");
      const saved = readRuns(out);
      expect(saved.map((r) => r.calls.map((c) => c.name))).toEqual(
        Array(4).fill(["checkAccountAccess", "fetchLabs", "submitOrder"]),
      );
      expect(run().stdout.toString()).not.toContain("coverage-ends hazard");
      expect(readRuns(out)).toHaveLength(4);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
