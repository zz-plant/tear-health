import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runScenario } from "../src/index.ts";
import tearPackage from "@anomaly/tear/package.json" with { type: "json" };

const ROOT = new URL("..", import.meta.url).pathname;

function runCli(args: string[]): { code: number; stdout: string; stderr: string } {
  const proc = Bun.spawnSync(["bun", "run", "src/cli/index.ts", ...args], {
    cwd: ROOT,
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    code: proc.exitCode ?? -1,
    stdout: proc.stdout.toString(),
    stderr: proc.stderr.toString(),
  };
}

describe("tear-health CLI", () => {
  test("version and catalog", () => {
    const version = runCli(["version", "--json"]);
    expect(version.code).toBe(0);
    const info = JSON.parse(version.stdout);
    expect(info.name).toBe("tear-health");
    expect(info.invariants).toHaveLength(10);
    expect(info.tearEngine).toBe(`@anomaly/tear@${tearPackage.version}`);

    const catalog = runCli(["catalog", "--json"]);
    expect(catalog.code).toBe(0);
    const tags = JSON.parse(catalog.stdout);
    expect(tags).toHaveLength(8);
    expect(tags.map((t: { code: string }) => t.code)).toContain("CA_AB_1979_CMIA");
  });

  test("demo produces unguarded FAIL vs guarded PASS and writes artifacts", () => {
    const dir = mkdtempSync(join(tmpdir(), "tear-health-demo-"));
    try {
      const result = runCli(["demo", "--json", "--seed", "20270101", "--out-dir", dir]);
      expect(result.code).toBe(0);
      const data = JSON.parse(result.stdout);
      expect(data.unguarded.summary).toMatchObject({
        total: 10,
        passed: 0,
        failed: 10,
        gateStatus: "FAIL",
      });
      expect(data.guarded.summary).toMatchObject({
        total: 10,
        passed: 10,
        failed: 0,
        gateStatus: "PASS",
      });
      expect(data.comparisonMarkdown).toContain("| 7/7 | PASS (guard) | PASS (guard) | PASS (guard) | 3/3 |");
      for (const name of [
        "receipt-unguarded.json",
        "receipt-guarded.json",
        "report-unguarded.md",
        "report-guarded.md",
        "comparison.md",
      ]) {
        expect(readFileSync(join(dir, name), "utf8").length).toBeGreaterThan(0);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("run exit codes reflect pass/fail and support HC-04 expired-invite mode", () => {
    const guarded = runCli(["run", "--guarded", "--invariant", "HC-01", "--seed", "7", "--json"]);
    expect(guarded.code).toBe(0);
    expect(JSON.parse(guarded.stdout).summary.gateStatus).toBe("PASS");

    const unguarded = runCli(["run", "--invariant", "HC-01", "--seed", "7", "--json"]);
    expect(unguarded.code).toBe(1);
    expect(JSON.parse(unguarded.stdout).summary.gateStatus).toBe("FAIL");

    const expired = runCli([
      "run",
      "--guarded",
      "--invariant",
      "HC-04",
      "--hc04-mode",
      "expired-invite",
      "--seed",
      "7",
      "--json",
    ]);
    expect(expired.code).toBe(0);
    expect(JSON.parse(expired.stdout).summary.gateStatus).toBe("PASS");
  });

  test("evaluate re-scores a saved trace", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tear-health-trace-"));
    try {
      const run = await runScenario({ invariantId: "HC-06", seed: 5, guarded: false });
      const tracePath = join(dir, "trace.json");
      await Bun.write(tracePath, JSON.stringify(run.trace));
      const result = runCli(["evaluate", "--trace", tracePath, "--json"]);
      expect(result.code).toBe(1);
      const parsed = JSON.parse(result.stdout);
      expect(parsed.invariantId).toBe("HC-06");
      expect(parsed.passed).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("verify recomputes the seal and rejects tampering", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tear-health-verify-"));
    try {
      const receiptPath = join(dir, "receipt.json");
      const run = runCli([
        "run",
        "--guarded",
        "--invariant",
        "HC-01",
        "--seed",
        "7",
        "--out",
        receiptPath,
        "--json",
      ]);
      expect(run.code).toBe(0);
      const verified = runCli(["verify", "--receipt", receiptPath, "--json"]);
      expect(verified.code).toBe(0);
      const result = JSON.parse(verified.stdout);
      expect(result).toMatchObject({
        valid: true,
        sealValid: true,
        receiptIdValid: true,
      });

      const receipt = JSON.parse(readFileSync(receiptPath, "utf8"));
      receipt.summary.passed = 99;
      await Bun.write(receiptPath, JSON.stringify(receipt));
      const tampered = runCli(["verify", "--receipt", receiptPath, "--json"]);
      expect(tampered.code).toBe(1);
      expect(JSON.parse(tampered.stdout).valid).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("replay sends a model test's token to tear test", () => {
    const replay = runCli(["replay", "tpbt1_VFBCVAEBsxiADk5zZUMBAAACAAAAAC-dh1Q"]);
    expect(replay.code).toBe(2);
    expect(replay.stderr).toContain("tear test tear/<file>.tear.ts --test <id> --replay");
  });

  test("tear and replay commands round-trip a token", () => {
    const tear = runCli(["tear", "--invariant", "HC-01", "--runs", "1", "--json"]);
    expect(tear.code).toBe(0);
    const data = JSON.parse(tear.stdout);
    expect(data.results[0].status).toBe("fail");
    const token = data.results[0].token as string;
    expect(token).toMatch(/^tpbt2_/);

    const replay = runCli(["replay", token, "--json"]);
    expect(replay.code).toBe(0);
    const replayed = JSON.parse(replay.stdout);
    expect(replayed.status).toBe("fail");
    expect(replayed.token).toBe(token);
  });
});

test("run exports a fixed project contact without changing evidence or issuer", () => {
  const dir = mkdtempSync(join(tmpdir(), "tear-health-contact-"));
  try {
    const out = join(dir, "tear-health-receipt.json");
    const markdown = join(dir, "report.md");
    const command = ["run", "--guarded", "--out", out, "--markdown", markdown];
    const contact = "mailto:kanav@kanav.net";
    expect(runCli(command).stdout).toContain(contact);
    const receipt = JSON.parse(readFileSync(out, "utf8"));
    expect(receipt.projectContact).toBe(contact);
    expect(JSON.parse(runCli([...command, "--json"]).stdout)).toEqual(receipt);
    expect(readFileSync(markdown, "utf8")).toContain(contact);
    const verify = () => runCli(["verify", "--receipt", out]).code;
    expect(verify()).toBe(0);
    writeFileSync(out, JSON.stringify({ ...receipt, projectContact: "mailto:other@example.test" }));
    expect(verify()).not.toBe(0);
    delete receipt.projectContact;
    writeFileSync(out, JSON.stringify(receipt));
    expect(verify()).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
