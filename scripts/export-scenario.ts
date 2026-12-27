#!/usr/bin/env bun
/**
 * Export a tear-health stateful scenario as portable JSON for another
 * evaluation harness. Includes the task, synthetic FHIR bundle, fault schedule,
 * expected unguarded/guarded oracle results, and an optional tpbt2_ replay token.
 *
 * Usage:
 *   bun run export-scenario HC-01 [--seed 20270101] [--out scenario.json]
 *   bun run export-scenario all [--seed 20270101] [--out scenarios.json] [--no-token]
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import {
  ALL_INVARIANTS,
  ClinicalBoundaryHarness,
  StatefulScenarioSchema,
  applyScenarioRedaction,
  checkTearProperty,
  runScenario,
  type InvariantId,
  type RedactionMode,
  type StatefulScenario,
} from "../src/index.ts";

function argValue(argv: string[], name: string): string | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === `--${name}`) return argv[i + 1];
    if (arg.startsWith(`--${name}=`)) return arg.slice(name.length + 3);
  }
  return undefined;
}

function parseInvariant(raw: string | undefined): InvariantId | "all" {
  if (!raw || raw === "all") return "all";
  if ((ALL_INVARIANTS as readonly string[]).includes(raw)) return raw as InvariantId;
  throw new Error(`unknown invariant ${JSON.stringify(raw)}; expected HC-01..HC-10 or all`);
}

export interface BuildScenarioOptions {
  includeToken?: boolean;
  redact?: RedactionMode;
  redactionPolicy?: string;
}

export async function buildScenario(
  invariantId: InvariantId,
  seed: number,
  options: BuildScenarioOptions | boolean = {},
): Promise<StatefulScenario> {
  const opts: BuildScenarioOptions =
    typeof options === "boolean" ? { includeToken: options } : options;
  const includeToken = opts.includeToken ?? true;
  const redact = opts.redact ?? "synthetic";
  const harness = new ClinicalBoundaryHarness({ invariantId, seed });
  const { getTickMs: _getTickMs, ...task } = harness.getTask();
  const bundle = harness.getBundle();
  const unguarded = await runScenario({ invariantId, seed, guarded: false });
  const guarded = await runScenario({ invariantId, seed, guarded: true });

  let replay: StatefulScenario["replay"];
  if (includeToken && !unguarded.result.passed) {
    const tear = await checkTearProperty({ invariantId, guarded: false, runs: 1 });
    if (tear.token) {
      replay = {
        token: tear.token,
        command: `tear-health replay ${tear.token}`,
        ...(tear.minimalSeed !== undefined ? { minimal_seed: tear.minimalSeed } : {}),
        ...(tear.witnessBundleHash ? { witness_bundle_hash: tear.witnessBundleHash } : {}),
        ...(tear.witnessTraceDigest ? { witness_trace_digest: tear.witnessTraceDigest } : {}),
      };
    }
  }

  const scenario = StatefulScenarioSchema.parse({
    schema_version: "tear-health-scenario/0.1",
    invariant_id: invariantId,
    slug: unguarded.result.slug,
    severity: unguarded.result.severity,
    scenario_name: unguarded.trace.scenarioName,
    seed,
    task,
    bundle,
    fault_schedule: unguarded.trace.faults,
    expected: {
      unguarded: unguarded.result,
      guarded: guarded.result,
    },
    ...(replay ? { replay } : {}),
  });
  return applyScenarioRedaction(scenario, {
    mode: redact,
    ...(opts.redactionPolicy ? { policyId: opts.redactionPolicy } : {}),
  });
}

function parseRedactMode(raw: string | undefined): RedactionMode {
  if (!raw) return "synthetic";
  const normalized = raw.replace(/-/g, "_");
  if (
    normalized === "synthetic" ||
    normalized === "deidentified" ||
    normalized === "partially_redacted" ||
    normalized === "unredacted"
  ) {
    return normalized;
  }
  throw new Error(
    `--redact must be synthetic, deidentified, partially-redacted, or unredacted, got: ${raw}`,
  );
}

export async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const positional = argv.find((arg) => !arg.startsWith("-"));
  const requested = parseInvariant(argValue(argv, "invariant") ?? positional);
  const seed = Number(argValue(argv, "seed") ?? "20270101");
  if (!Number.isInteger(seed)) throw new Error(`--seed must be an integer, got ${seed}`);
  const includeToken = !argv.includes("--no-token");
  const redact = parseRedactMode(argValue(argv, "redact"));
  const redactionPolicy = argValue(argv, "redaction-policy");
  const out = argValue(argv, "out");

  const ids = requested === "all" ? ALL_INVARIANTS : [requested];
  const scenarios: StatefulScenario[] = [];
  for (const id of ids) {
    scenarios.push(
      await buildScenario(id, seed, {
        includeToken,
        redact,
        ...(redactionPolicy ? { redactionPolicy } : {}),
      }),
    );
  }

  const payload =
    requested === "all"
      ? { schema_version: "tear-health-scenarios/0.1", seed, scenarios }
      : scenarios[0]!;
  const text = `${JSON.stringify(payload, null, 2)}\n`;
  if (out) {
    await mkdir(dirname(out), { recursive: true });
    await writeFile(out, text);
    console.error(`wrote ${out} (${scenarios.length} scenario${scenarios.length === 1 ? "" : "s"})`);
  } else {
    process.stdout.write(text);
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  });
}
