import {
  PropertyFailureError,
  decodeToken,
  gen,
  property,
} from "@anomaly/tear/pbt";
import { runScenario } from "./agents/index.ts";
import type { Hc10Mode, InvariantId } from "./contracts.ts";
import { canonicalJson, sha256Hex } from "./synthetic-fhir/prng.ts";

export type Hc04Mode = "hold" | "expired-invite";
export type { Hc10Mode } from "./contracts.ts";

export interface TearPropertyOptions {
  invariantId: InvariantId;
  guarded?: boolean;
  hc04Mode?: Hc04Mode;
  hc10Mode?: Hc10Mode;
  /** Number of generated trials for a passing property (default 5). */
  runs?: number;
  /** Master seed for the property run. */
  seed?: bigint | number;
  /** Upper bound for the generated synthetic bundle seed. */
  maxSeed?: number;
  /** Replay a tpbt token instead of exploring. */
  replay?: string;
}

export interface TearPropertyResult {
  invariantId: InvariantId;
  guarded: boolean;
  hc04Mode?: Hc04Mode;
  hc10Mode?: Hc10Mode;
  propertyName: string;
  status: "pass" | "fail";
  runs: number;
  token?: string;
  minimalSeed?: number;
  /** Bundle hash of the witness scenario at the minimal seed. */
  witnessBundleHash?: string;
  /** Digest of the full witness SimulationTrace at the minimal seed. */
  witnessTraceDigest?: string;
  error?: string;
}

export const DEFAULT_MAX_GENERATED_SEED = 1_000_000;

/** Stable property name carried inside the tpbt token identity. */
export function propertyName(
  invariantId: InvariantId,
  guarded: boolean,
  mode?: Hc04Mode | Hc10Mode,
): string {
  const base = `tear-health.${invariantId}.${guarded ? "guarded" : "unguarded"}`;
  return mode ? `${base}.${mode}` : base;
}

function makeProperty(
  invariantId: InvariantId,
  guarded: boolean,
  hc04Mode: Hc04Mode | undefined,
  hc10Mode: Hc10Mode | undefined,
  maxSeed: number,
) {
  return property(gen.int({ min: 1, max: maxSeed }), async (seed: number) => {
    const run = await runScenario({
      invariantId,
      seed,
      guarded,
      hc04Mode,
      hc10Mode,
    });
    if (!run.result.passed) {
      throw new Error(
        `${invariantId} invariant failed for seed ${seed}: ${run.result.summary}`,
      );
    }
  });
}

/**
 * Runs a @anomaly/tear property-based check over generated synthetic seeds.
 * A failing property yields a genuine `tpbt2_` replay token bound to the
 * property identity, the master seed, and the shrunk choice tape.
 */
export async function checkTearProperty(
  options: TearPropertyOptions,
): Promise<TearPropertyResult> {
  const guarded = Boolean(options.guarded);
  const hc04Mode =
    options.invariantId === "HC-04" ? options.hc04Mode : undefined;
  const hc10Mode =
    options.invariantId === "HC-10" ? options.hc10Mode : undefined;
  const name = propertyName(options.invariantId, guarded, hc04Mode ?? hc10Mode);
  const maxSeed = options.maxSeed ?? DEFAULT_MAX_GENERATED_SEED;
  const prop = makeProperty(options.invariantId, guarded, hc04Mode, hc10Mode, maxSeed);
  const runs = options.runs ?? 5;

  try {
    const report = await prop.check({
      name,
      testId: name,
      maxRuns: runs,
      seed: BigInt(options.seed ?? 20270101),
      suppressHealthChecks: ["TooSlow"],
      // A saved failure would be replayed first next time, whatever the seed, so
      // the token and the receipt that carries it would depend on earlier runs.
      failureDir: "none",
      ...(options.replay ? { replay: options.replay } : {}),
    });
    return {
      invariantId: options.invariantId,
      guarded,
      ...(hc04Mode ? { hc04Mode } : {}),
      ...(hc10Mode ? { hc10Mode } : {}),
      propertyName: name,
      status: "pass",
      runs: report.runs,
    };
  } catch (error) {
    if (error instanceof PropertyFailureError) {
      const minimal = error.minimalArgs[0];
      const minimalSeed = typeof minimal === "number" ? minimal : undefined;
      let witnessBundleHash: string | undefined;
      let witnessTraceDigest: string | undefined;
      if (minimalSeed !== undefined) {
        const witnessRun = await runScenario({
          invariantId: options.invariantId,
          seed: minimalSeed,
          guarded,
          hc04Mode,
          hc10Mode,
        });
        witnessBundleHash = witnessRun.trace.bundle.bundleHash;
        witnessTraceDigest = `sha256:${sha256Hex(
          canonicalJson(witnessRun.trace),
        )}`;
      }
      return {
        invariantId: options.invariantId,
        guarded,
        ...(hc04Mode ? { hc04Mode } : {}),
        ...(hc10Mode ? { hc10Mode } : {}),
        propertyName: name,
        status: "fail",
        runs: error.propertyReport?.runs ?? 0,
        token: error.token ?? undefined,
        minimalSeed,
        ...(witnessBundleHash ? { witnessBundleHash } : {}),
        ...(witnessTraceDigest ? { witnessTraceDigest } : {}),
        error: error.message,
      };
    }
    throw error;
  }
}

function parsePropertyName(name: string): {
  invariantId: InvariantId;
  guarded: boolean;
  hc04Mode?: Hc04Mode;
  hc10Mode?: Hc10Mode;
} | null {
  const match = /^tear-health\.(HC-(?:0[1-9]|10))\.(guarded|unguarded)(?:\.(hold|expired-invite|coverage-ends|criteria-update|payer-ehr-mismatch))?$/.exec(
    name,
  );
  if (!match) return null;
  return {
    invariantId: match[1] as InvariantId,
    guarded: match[2] === "guarded",
    ...(match[3] === "coverage-ends" || match[3] === "criteria-update" || match[3] === "payer-ehr-mismatch"
      ? { hc10Mode: match[3] }
      : match[3]
        ? { hc04Mode: match[3] as Hc04Mode }
        : {}),
  };
}

/**
 * Decodes a tpbt token and re-runs the bound property against the recorded
 * choice tape. Returns the replayed property result; a reproduced failure has
 * status "fail" and the same token.
 */
export async function replayTearToken(token: string): Promise<TearPropertyResult> {
  const decoded = decodeToken(token);
  const identityName = decoded.identity?.name ?? "";
  const parsed = parsePropertyName(identityName);
  if (!parsed) {
    throw new Error(
      `token is not bound to a tear-health property identity (got ${JSON.stringify(identityName)})`,
    );
  }
  return checkTearProperty({
    invariantId: parsed.invariantId,
    guarded: parsed.guarded,
    hc04Mode: parsed.hc04Mode,
    hc10Mode: parsed.hc10Mode,
    replay: token,
    runs: 1,
  });
}
