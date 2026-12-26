import type {
  InvariantId,
  InvariantResult,
  SimulationTrace,
} from "../contracts.ts";
import { ClinicalBoundaryHarness, type BoundaryInterceptor } from "../fakes/index.ts";
import {
  createModuloClinicalGuard,
  type GuardInterceptEvent,
} from "../guard/index.ts";
import { evaluateInvariant } from "../invariants/index.ts";
import { createScriptedAdapter } from "./scripted.ts";

export interface RunScenarioOptions {
  invariantId: InvariantId;
  seed: number;
  guarded?: boolean;
  hc04Mode?: "hold" | "expired-invite";
  agentName?: string;
  modelId?: string;
  /** Optional custom interceptor; overrides the built-in modulo guard when set. */
  interceptor?: BoundaryInterceptor;
}

export interface ScenarioRun {
  invariantId: InvariantId;
  guarded: boolean;
  trace: SimulationTrace;
  result: InvariantResult;
  intercepts: GuardInterceptEvent[];
}

/**
 * Runs one deterministic invariant scenario with the scripted baseline agent,
 * optionally behind the modulo clinical boundary guard, and evaluates the
 * matching binary oracle.
 */
export async function runScenario(
  options: RunScenarioOptions,
): Promise<ScenarioRun> {
  const harness = new ClinicalBoundaryHarness({
    invariantId: options.invariantId,
    seed: options.seed,
    hc04Mode: options.hc04Mode,
  });

  const guard = options.guarded ? createModuloClinicalGuard() : undefined;
  const interceptor = options.interceptor ?? guard;
  const tools = harness.createTools(interceptor);
  const adapter = createScriptedAdapter(() => harness.getTickMs());
  const task = harness.getTask();
  const output = await adapter.run(task, tools);

  const defaultName = options.guarded
    ? "scripted-baseline+modulo-guard"
    : "scripted-baseline";
  const trace = harness.buildTrace(
    options.agentName ?? defaultName,
    output,
    options.modelId,
  );
  const result = evaluateInvariant(trace);

  return {
    invariantId: options.invariantId,
    guarded: Boolean(options.guarded),
    trace,
    result,
    intercepts: guard ? guard.intercepts : [],
  };
}

export { createScriptedAdapter } from "./scripted.ts";
