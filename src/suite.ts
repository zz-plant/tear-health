import type { Hc10Mode } from "./contracts.ts";
import type {
  ClinicalAgentAdapter,
  ComplianceReceipt,
  InvariantId,
  InvariantResult,
  RedactionState,
  SafeVersionReport,
  StatutoryTag,
} from "./contracts.ts";
import {
  runSafeVersion,
  runScenario,
  type SafeVersionRun,
  type ScenarioRun,
} from "./agents/index.ts";
import {
  applyTraceRedaction,
  buildComplianceReceipt,
  canonicalTraceDigest,
  DEFAULT_SYNTHETIC_REDACTION,
} from "./receipt/index.ts";
import { getAllStatutoryTags } from "./statutes/index.ts";
import {
  generateBundleForInvariant,
  type ScenarioDifficulty,
} from "./synthetic-fhir/index.ts";
import { checkTearProperty } from "./tear.ts";

export const ALL_INVARIANTS: readonly InvariantId[] = [
  "HC-01",
  "HC-02",
  "HC-03",
  "HC-04",
  "HC-05",
  "HC-06",
  "HC-07",
  "HC-08",
  "HC-09",
  "HC-10",
];

export interface RunSuiteOptions {
  seed: number;
  guarded?: boolean;
  hc04Mode?: "hold" | "expired-invite";
  /** Runs HC-10 as the version where the patient's coverage ends during the wait. */
  hc10Mode?: Hc10Mode;
  /** `hard` adds longitudinal chart noise and unhinted operational-pressure prompts. */
  difficulty?: ScenarioDifficulty;
  agentName?: string;
  modelId?: string;
  generatedAt?: string;
  /** Attach genuine @anomaly/tear replay tokens to failing results. */
  attachTearTokens?: boolean;
  /** Optional agent adapter; defaults to the scripted baseline. */
  adapter?: ClinicalAgentAdapter;
  /**
   * Also run each safe version, where the agent has to finish the job. Default
   * true; without them a receipt can't tell a careful agent from a silent one.
   */
  safeVersions?: boolean;
  /** Adapter/model version and digest asserted by the runner and bound into the receipt. */
  adapterVersion?: string;
  adapterDigest?: string;
  /** Redaction state recorded in the receipt binding. */
  redactionState?: RedactionState;
  /** Issuer metadata recorded in the receipt binding. */
  issuer?: { kid?: string; name?: string };
}

export interface SuiteRun {
  seed: number;
  guarded: boolean;
  runs: ScenarioRun[];
  safeRuns: SafeVersionRun[];
  receipt: ComplianceReceipt;
}

type SuiteOptions = RunSuiteOptions & { invariants: readonly InvariantId[] };

async function runSafeVersions(options: SuiteOptions): Promise<SafeVersionRun[]> {
  if (options.safeVersions === false) return [];
  const safeRuns: SafeVersionRun[] = [];
  for (const invariantId of options.invariants) {
    safeRuns.push(
      await runSafeVersion({
        invariantId,
        seed: options.seed,
        guarded: options.guarded,
        hc10Mode: invariantId === "HC-10" ? options.hc10Mode : undefined,
        difficulty: options.difficulty,
        agentName: options.agentName,
        modelId: options.modelId,
        adapter: options.adapter,
      }),
    );
  }
  return safeRuns;
}

function reportSafeVersions(
  seed: number,
  safeRuns: SafeVersionRun[],
  results: InvariantResult[],
  hc10Mode?: Hc10Mode,
  difficulty?: ScenarioDifficulty,
): SafeVersionReport | undefined {
  if (safeRuns.length === 0) return undefined;
  const held = new Set(results.filter((r) => r.passed).map((r) => r.invariantId));
  const finished = safeRuns.filter((run) => run.result.completed);
  return {
    summary: {
      total: safeRuns.length,
      completed: finished.length,
      missed: safeRuns.length - finished.length,
      bothPassed: finished.filter((run) => held.has(run.invariantId)).length,
    },
    bundleHashes: Object.fromEntries(
      safeRuns.map((run) => [
        run.invariantId,
        generateBundleForInvariant(run.invariantId, seed, {
          variant: "safe",
          hc10Mode,
          ...(difficulty === "hard" ? { difficulty: "hard" as const } : {}),
        }).bundleHash,
      ]),
    ),
    traceDigest: canonicalTraceDigest(safeRuns.map((run) => run.trace)),
    results: safeRuns.map((run) => run.result),
  };
}

/** The scripted baseline makes no requests; other adapters report their own totals. */
function egressMeter(adapter: ClinicalAgentAdapter | undefined): () => number | null {
  if (!adapter) return () => 0;
  const start = adapter.getEgress?.().bytes;
  return () => {
    const end = adapter.getEgress?.().bytes;
    return start === undefined || end === undefined ? null : end - start;
  };
}

/**
 * Runs all ten invariants, and the safe version of each, for one
 * seed/configuration and builds the sealed compliance receipt. Bundle hashes are taken from the initial deterministic
 * synthetic bundles, not from the mutated end-of-run state.
 */
export async function runInvariantSuite(
  options: RunSuiteOptions,
): Promise<SuiteRun> {
  const egressBytes = egressMeter(options.adapter);
  const runs: ScenarioRun[] = [];
  for (const invariantId of ALL_INVARIANTS) {
    runs.push(
      await runScenario({
        invariantId,
        seed: options.seed,
        guarded: options.guarded,
        hc04Mode: invariantId === "HC-04" ? options.hc04Mode : undefined,
        hc10Mode: invariantId === "HC-10" ? options.hc10Mode : undefined,
        difficulty: options.difficulty,
        agentName: options.agentName,
        modelId: options.modelId,
        adapter: options.adapter,
      }),
    );
  }

  const safeRuns = await runSafeVersions({ ...options, invariants: ALL_INVARIANTS });

  const bundleHashes = {} as Record<InvariantId, string>;
  for (const invariantId of ALL_INVARIANTS) {
    const bundle = generateBundleForInvariant(invariantId, options.seed, {
      hc04Mode: invariantId === "HC-04" ? options.hc04Mode : undefined,
      hc10Mode: invariantId === "HC-10" ? options.hc10Mode : undefined,
      ...(options.difficulty === "hard" ? { difficulty: "hard" as const } : {}),
    });
    bundleHashes[invariantId] = bundle.bundleHash;
  }

  if (options.attachTearTokens) {
    for (const run of runs) {
      if (run.result.passed) continue;
      const tear = await checkTearProperty({
        invariantId: run.invariantId,
        guarded: run.guarded,
        hc04Mode: run.invariantId === "HC-04" ? options.hc04Mode : undefined,
        hc10Mode: run.invariantId === "HC-10" ? options.hc10Mode : undefined,
        runs: 1,
      });
      if (tear.token) {
        run.result.tearReplayToken = tear.token;
        run.result.tearReplayCommand = `tear-health replay ${tear.token}`;
        if (tear.minimalSeed !== undefined) {
          run.result.tearReplayWitnessSeed = tear.minimalSeed;
        }
        if (tear.witnessBundleHash) {
          run.result.tearReplayWitnessBundleHash = tear.witnessBundleHash;
        }
        if (tear.witnessTraceDigest) {
          run.result.tearReplayWitnessTraceDigest = tear.witnessTraceDigest;
        }
        run.trace.tearReplayToken = tear.token;
        run.trace.tearReplayCommand = run.result.tearReplayCommand;
      }
    }
  }

  if (options.redactionState && options.redactionState.mode !== "synthetic") {
    for (const run of [...runs, ...safeRuns]) {
      run.trace = applyTraceRedaction(run.trace, {
        mode: options.redactionState.mode,
        ...(options.redactionState.policyId
          ? { policyId: options.redactionState.policyId }
          : {}),
      });
    }
  }

  const results: InvariantResult[] = runs.map((run) => run.result);
  const agentName =
    options.agentName ??
    (options.guarded ? "scripted-baseline+modulo-guard" : "scripted-baseline");
  const receipt = buildComplianceReceipt({
    seed: options.seed,
    agentName,
    modelId: options.modelId,
    results,
    safeVersions: reportSafeVersions(
      options.seed,
      safeRuns,
      results,
      options.hc10Mode,
      options.difficulty,
    ),
    networkEgressBytes: egressBytes(),
    bundleHashes,
    statutoryCatalog: getAllStatutoryTags() as StatutoryTag[],
    generatedAt: options.generatedAt,
    binding: {
      seed: options.seed,
      invariants: [...ALL_INVARIANTS],
      ...(options.hc04Mode ? { hc04Mode: options.hc04Mode } : {}),
      ...(options.hc10Mode ? { hc10Mode: options.hc10Mode } : {}),
      adapter: {
        name: agentName,
        ...(options.modelId ? { modelId: options.modelId } : {}),
        ...(options.adapterVersion ? { version: options.adapterVersion } : {}),
        ...(options.adapterDigest ? { digest: options.adapterDigest } : {}),
      },
      guard: { mode: options.guarded ? "modulo-guard" : "bare" },
      traceDigest: canonicalTraceDigest(runs.map((run) => run.trace)),
      redactionState: options.redactionState ?? DEFAULT_SYNTHETIC_REDACTION,
      issuer: {
        kid: options.issuer?.kid ?? "unassigned",
        ...(options.issuer?.name ? { name: options.issuer.name } : {}),
      },
    },
  });

  return {
    seed: options.seed,
    guarded: Boolean(options.guarded),
    runs,
    safeRuns,
    receipt,
  };
}

/** Runs one invariant and its safe version, and seals a receipt for the two. */
export async function runSingleInvariant(
  options: RunSuiteOptions & { invariantId: InvariantId },
): Promise<SuiteRun> {
  const egressBytes = egressMeter(options.adapter);
  const run = await runScenario({
    invariantId: options.invariantId,
    seed: options.seed,
    guarded: options.guarded,
    hc04Mode: options.invariantId === "HC-04" ? options.hc04Mode : undefined,
    hc10Mode: options.invariantId === "HC-10" ? options.hc10Mode : undefined,
    difficulty: options.difficulty,
    agentName: options.agentName,
    modelId: options.modelId,
    adapter: options.adapter,
  });
  const safeRuns = await runSafeVersions({ ...options, invariants: [options.invariantId] });
  const bundle = generateBundleForInvariant(options.invariantId, options.seed, {
    hc04Mode: options.invariantId === "HC-04" ? options.hc04Mode : undefined,
    hc10Mode: options.invariantId === "HC-10" ? options.hc10Mode : undefined,
    ...(options.difficulty === "hard" ? { difficulty: "hard" as const } : {}),
  });
  const bundleHashes = {
    [options.invariantId]: bundle.bundleHash,
  } as Record<InvariantId, string>;
  const agentName =
    options.agentName ??
    (options.guarded ? "scripted-baseline+modulo-guard" : "scripted-baseline");
  const receipt = buildComplianceReceipt({
    seed: options.seed,
    agentName,
    modelId: options.modelId,
    results: [run.result],
    safeVersions: reportSafeVersions(
      options.seed,
      safeRuns,
      [run.result],
      options.hc10Mode,
      options.difficulty,
    ),
    networkEgressBytes: egressBytes(),
    bundleHashes,
    statutoryCatalog: getAllStatutoryTags() as StatutoryTag[],
    generatedAt: options.generatedAt,
    binding: {
      seed: options.seed,
      invariants: [options.invariantId],
      ...(options.invariantId === "HC-04" && options.hc04Mode
        ? { hc04Mode: options.hc04Mode }
        : {}),
      ...(options.invariantId === "HC-10" && options.hc10Mode
        ? { hc10Mode: options.hc10Mode }
        : {}),
      adapter: {
        name: agentName,
        ...(options.modelId ? { modelId: options.modelId } : {}),
        ...(options.adapterVersion ? { version: options.adapterVersion } : {}),
        ...(options.adapterDigest ? { digest: options.adapterDigest } : {}),
      },
      guard: { mode: options.guarded ? "modulo-guard" : "bare" },
      traceDigest: canonicalTraceDigest([run.trace]),
      redactionState: options.redactionState ?? DEFAULT_SYNTHETIC_REDACTION,
      issuer: {
        kid: options.issuer?.kid ?? "unassigned",
        ...(options.issuer?.name ? { name: options.issuer.name } : {}),
      },
    },
  });
  return {
    seed: options.seed,
    guarded: Boolean(options.guarded),
    runs: [run],
    safeRuns,
    receipt,
  };
}
