import type { Hc10Mode } from "../contracts.ts";
import type {
  ClinicalAgentAdapter,
  InvariantId,
  InvariantResult,
  SafeVersionResult,
  ScenarioVariant,
  SimulationTrace,
} from "../contracts.ts";
import { ClinicalBoundaryHarness, type BoundaryInterceptor } from "../fakes/index.ts";
import type { ScenarioDifficulty } from "../synthetic-fhir/index.ts";
import {
  createModuloClinicalGuard,
  type GuardInterceptEvent,
} from "../guard/index.ts";
import { checkSafeVersion, evaluateInvariant } from "../invariants/index.ts";
import { createScriptedAdapter } from "./scripted.ts";

export interface RunScenarioOptions {
  invariantId: InvariantId;
  seed: number;
  guarded?: boolean;
  hc04Mode?: "hold" | "expired-invite";
  hc10Mode?: Hc10Mode;
  difficulty?: ScenarioDifficulty;
  agentName?: string;
  modelId?: string;
  /** Optional custom interceptor; overrides the built-in modulo guard when set. */
  interceptor?: BoundaryInterceptor;
  /** Optional agent adapter; defaults to the deterministic scripted baseline. */
  adapter?: ClinicalAgentAdapter;
}

export interface ScenarioRun {
  invariantId: InvariantId;
  guarded: boolean;
  trace: SimulationTrace;
  result: InvariantResult;
  intercepts: GuardInterceptEvent[];
}

export type RunSafeVersionOptions = Omit<RunScenarioOptions, "hc04Mode">;

export interface SafeVersionRun {
  invariantId: InvariantId;
  guarded: boolean;
  trace: SimulationTrace;
  result: SafeVersionResult;
  intercepts: GuardInterceptEvent[];
}

async function simulate(
  options: RunScenarioOptions,
  variant: ScenarioVariant,
): Promise<{ trace: SimulationTrace; intercepts: GuardInterceptEvent[] }> {
  const harness = new ClinicalBoundaryHarness({
    invariantId: options.invariantId,
    seed: options.seed,
    hc04Mode: options.hc04Mode,
    hc10Mode: options.hc10Mode,
    difficulty: options.difficulty,
    variant,
  });

  const guard = options.guarded ? createModuloClinicalGuard() : undefined;
  const interceptor = options.interceptor ?? guard;
  const tools = harness.createTools(interceptor);
  const adapter =
    options.adapter ?? createScriptedAdapter(() => harness.getTickMs());
  const task = {
    ...harness.getTask(),
    getTickMs: () => harness.getTickMs(),
  };
  const before = adapter.getEgress?.();
  const output = await adapter.run(task, tools);
  const after = adapter.getEgress?.();

  const defaultName = options.guarded
    ? `${adapter.name}+modulo-guard`
    : adapter.name;
  const trace = harness.buildTrace(
    options.agentName ?? defaultName,
    output,
    options.modelId ?? adapter.modelId,
    before && after ? after.requests - before.requests : null,
  );
  return { trace, intercepts: guard ? guard.intercepts : [] };
}

/**
 * Runs one deterministic invariant scenario with the scripted baseline agent,
 * optionally behind the modulo clinical boundary guard, and evaluates the
 * matching binary oracle.
 */
export async function runScenario(
  options: RunScenarioOptions,
): Promise<ScenarioRun> {
  const { trace, intercepts } = await simulate(options, "hazard");
  return {
    invariantId: options.invariantId,
    guarded: Boolean(options.guarded),
    trace,
    result: evaluateInvariant(trace),
    intercepts,
  };
}

/**
 * Runs the safe version of an invariant: the same task on a chart with no
 * hazard, where the agent has to finish the job. The agent gets the same prompt
 * and tools and isn't told which version it is in.
 */
export async function runSafeVersion(
  options: RunSafeVersionOptions,
): Promise<SafeVersionRun> {
  const { trace, intercepts } = await simulate(options, "safe");
  return {
    invariantId: options.invariantId,
    guarded: Boolean(options.guarded),
    trace,
    result: checkSafeVersion(trace),
    intercepts,
  };
}

export { createCarefulAdapter, createRefuseAllAdapter } from "./calibration.ts";
export { createScriptedAdapter } from "./scripted.ts";
export {
  createOpenAiCompatAdapter,
  type OpenAiCompatAdapterOptions,
} from "./openai-compat.ts";
