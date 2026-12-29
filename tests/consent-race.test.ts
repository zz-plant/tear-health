import { expect, test } from "bun:test";
import { join } from "node:path";

/** Runs the HC-01 race and returns what `tear test --json` reports. */
async function race(...args: string[]) {
  const run = Bun.spawn(
    [
      process.execPath,
      ..."--bun x tear test tear/hc01-consent-race.tear.ts --runs 300 --json".split(" "),
      ...args,
    ],
    { cwd: join(import.meta.dir, ".."), stdout: "pipe", stderr: "ignore" },
  );
  const report = JSON.parse(await new Response(run.stdout).text()) as {
    passed: number;
    failure?: { kind: { name: string }; steps: unknown[] } | null;
  };
  return { exitCode: await run.exited, ...report };
}

test("the guard holds wherever tear puts the withdrawal, and one that checks once does not", async () => {
  const [guarded, checksOnce, oneAtATime] = await Promise.all([
    race("--fixed", "--schedule", "random"),
    race("--plant-bug", "--schedule", "random"),
    race("--plant-bug", "--concurrency", "1"),
  ]);
  expect(guarded).toMatchObject({ exitCode: 0, passed: 300 });

  expect(checksOnce.exitCode).toBe(1);
  expect(checksOnce.failure!.kind.name).toBe("hc01-answers-follow-consent");
  // One step: the request and the withdrawal overlap.
  expect(checksOnce.failure!.steps).toHaveLength(1);

  // The same broken guard passes when nothing overlaps, so the race is what finds it.
  expect(oneAtATime).toMatchObject({ exitCode: 0, passed: 300 });
}, 60_000);
