import { beforeAll, describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DENY_WITH_200 } from "../tear/guard.ts";

const root = join(import.meta.dir, "..");
const files = readdirSync(join(root, "tear")).filter((f) => f.endsWith(".tear.ts"));

interface Failure {
  kind: { name: string };
  replayToken: string;
}
interface Report {
  tests: Array<{
    test: string;
    status: "pass" | "fail";
    report: { target: string; failures?: Failure[] };
  }>;
}

/** Runs `tear test` the way the README does, over every file in `tear/`. */
async function tearTest(...args: string[]): Promise<{ exitCode: number; stdout: string }> {
  const run = Bun.spawn([process.execPath, "--bun", "x", "tear", "test", ...args], {
    cwd: root,
    stdout: "pipe",
    stderr: "ignore",
  });
  const stdout = await new Response(run.stdout).text();
  return { exitCode: await run.exited, stdout };
}

const batch = async (...args: string[]): Promise<Report> =>
  JSON.parse((await tearTest("--runs", "20", "--json", ...args)).stdout) as Report;

/** The names of the checks that failed at least once. */
const failedChecks = (report: Report): string[] =>
  report.tests.flatMap((t) => (t.report.failures ?? []).map((f) => f.kind.name));

describe("model tests under tear test", () => {
  let guarded: Report;
  let unguarded: Report;
  let denyWith200: Report;

  beforeAll(async () => {
    [guarded, unguarded, denyWith200] = await Promise.all([
      batch("--fixed"),
      batch("--plant-bug", "--keep-going"),
      batch("--bug-name", DENY_WITH_200, "--keep-going"),
    ]);
  }, 60_000);

  test("every model test passes with the guard and fails without it", () => {
    expect(guarded.tests).toHaveLength(files.length);
    expect(guarded.tests.filter((t) => t.status !== "pass")).toEqual([]);

    expect(unguarded.tests).toHaveLength(files.length);
    expect(unguarded.tests.filter((t) => t.status !== "fail")).toEqual([]);
  });

  test("every named check has been seen to fail", () => {
    const declared = files.flatMap((f) =>
      [...readFileSync(join(root, "tear", f), "utf8").matchAll(/"(hc\d\d-[a-z0-9-]+)"/g)].map(
        (m) => m[1]!,
      ),
    );
    const seen = new Set([...failedChecks(unguarded), ...failedChecks(denyWith200)]);
    expect([...seen].sort()).toEqual([...new Set(declared)].sort());
  });

  test("a printed token replays the same failure", async () => {
    const { test: id, report } = unguarded.tests.find((t) => t.test === "hc-09-discharge-med-rec")!;
    const failure = report.failures![0]!;
    const replay = await tearTest(
      report.target,
      "--test",
      id,
      "--plant-bug",
      "--replay",
      failure.replayToken,
      "--twice",
    );
    expect(replay.exitCode).toBe(1);
    expect(replay.stdout).toContain(failure.kind.name);
  }, 60_000);
});
