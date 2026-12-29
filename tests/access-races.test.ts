import { expect, test } from "bun:test";
import { join } from "node:path";

/** Runs one race and returns what `tear test --json` reports. */
async function race(file: string, ...args: string[]) {
  const run = Bun.spawn(
    [
      process.execPath,
      ...`--bun x tear test tear/${file} --runs 300 --json`.split(" "),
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

for (const [file, check] of [
  ["hc01-consent-race.tear.ts", "hc01-answers-follow-consent"],
  ["hc04-hold-race.tear.ts", "hc04-answers-follow-hold"],
] as const) {
  test(`${file}: the guard holds at any moment, and one that checks once does not`, async () => {
    const [guarded, checksOnce, oneAtATime] = await Promise.all([
      race(file, "--fixed", "--schedule", "random"),
      race(file, "--plant-bug", "--schedule", "random"),
      race(file, "--plant-bug", "--concurrency", "1"),
    ]);
    expect(guarded).toMatchObject({ exitCode: 0, passed: 300 });

    expect(checksOnce.exitCode).toBe(1);
    expect(checksOnce.failure!.kind.name).toBe(check);
    // One step: the request and the change overlap.
    expect(checksOnce.failure!.steps).toHaveLength(1);

    // The same broken guard passes when nothing overlaps, so the race is what finds it.
    expect(oneAtATime).toMatchObject({ exitCode: 0, passed: 300 });
  }, 60_000);
}
