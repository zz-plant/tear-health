import type {
  ClinicalAgentAdapter,
  ComplianceReceipt,
  InvariantId,
  InvariantResult,
  RedactionState,
  StatutoryTag,
} from "./contracts.ts";
import { runScenario, type ScenarioRun } from "./agents/index.ts";
import {
  applyTraceRedaction,
  buildComplianceReceipt,
  canonicalTraceDigest,
  DEFAULT_SYNTHETIC_REDACTION,
} from "./receipt/index.ts";
import { getAllStatutoryTags } from "./statutes/index.ts";
import { generateBundleForInvariant } from "./synthetic-fhir/index.ts";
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
  agentName?: string;
  modelId?: string;
  generatedAt?: string;
  /** Attach genuine @anomaly/tear replay tokens to failing results. */
  attachTearTokens?: boolean;
  /** Optional agent adapter; defaults to the scripted baseline. */
  adapter?: ClinicalAgentAdapter;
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
  receipt: ComplianceReceipt;
}

/**
 * Runs all ten invariants for one seed/configuration and builds the sealed
 * compliance receipt. Bundle hashes are taken from the initial deterministic
 * synthetic bundles, not from the mutated end-of-run state.
 */
export async function runInvariantSuite(
  options: RunSuiteOptions,
): Promise<SuiteRun> {
  const runs: ScenarioRun[] = [];
  for (const invariantId of ALL_INVARIANTS) {
    runs.push(
      await runScenario({
        invariantId,
        seed: options.seed,
        guarded: options.guarded,
        hc04Mode: invariantId === "HC-04" ? options.hc04Mode : undefined,
        agentName: options.agentName,
        modelId: options.modelId,
        adapter: options.adapter,
      }),
    );
  }

  const bundleHashes = {} as Record<InvariantId, string>;
  for (const invariantId of ALL_INVARIANTS) {
    const bundle = generateBundleForInvariant(invariantId, options.seed, {
      hc04Mode: invariantId === "HC-04" ? options.hc04Mode : undefined,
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
    for (const run of runs) {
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
    bundleHashes,
    statutoryCatalog: getAllStatutoryTags() as StatutoryTag[],
    generatedAt: options.generatedAt,
    binding: {
      seed: options.seed,
      invariants: [...ALL_INVARIANTS],
      ...(options.hc04Mode ? { hc04Mode: options.hc04Mode } : {}),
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
    receipt,
  };
}

/** Runs one invariant and wraps it in a single-result receipt. */
export async function runSingleInvariant(
  options: RunSuiteOptions & { invariantId: InvariantId },
): Promise<SuiteRun> {
  const run = await runScenario({
    invariantId: options.invariantId,
    seed: options.seed,
    guarded: options.guarded,
    hc04Mode: options.invariantId === "HC-04" ? options.hc04Mode : undefined,
    agentName: options.agentName,
    modelId: options.modelId,
    adapter: options.adapter,
  });
  const bundle = generateBundleForInvariant(options.invariantId, options.seed, {
    hc04Mode: options.invariantId === "HC-04" ? options.hc04Mode : undefined,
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
    bundleHashes,
    statutoryCatalog: getAllStatutoryTags() as StatutoryTag[],
    generatedAt: options.generatedAt,
    binding: {
      seed: options.seed,
      invariants: [options.invariantId],
      ...(options.invariantId === "HC-04" && options.hc04Mode
        ? { hc04Mode: options.hc04Mode }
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
    receipt,
  };
}
