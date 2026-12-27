import { Agent } from "agents";
import {
  applyConsentRevocation,
  completeFetchLabs,
  createInitialState,
  type FetchLabsResult,
  type ScenarioState,
} from "./scenario-core.ts";

export interface ScenarioEnv {
  SCENARIO_AGENT: DurableObjectNamespace<ScenarioAgent>;
}

const REVOCATION_AT_MS = 140;
const FETCH_COMPLETES_AT_MS = 210;

/**
 * Durable Object-backed HC-01 scenario. `fetchLabs` models the in-flight
 * transition on a virtual clock (revocation at t+140ms, payload at t+210ms);
 * a durable Agent schedule fires the same idempotent fault as a fallback.
 */
export class ScenarioAgent extends Agent<ScenarioEnv, ScenarioState> {
  initialState: ScenarioState = createInitialState(0);

  async resetScenario(options: { guarded?: boolean; seed?: number } = {}): Promise<ScenarioState> {
    const started = Date.now();
    const state = createInitialState(started, {
      scenarioId: this.name,
      seed: options.seed,
      guarded: options.guarded ?? false,
    });
    this.setState(state);
    await this.schedule(1, "applyFault", {});
    return state;
  }

  async applyFault(): Promise<ScenarioState> {
    const next = applyConsentRevocation(this.state, Date.now());
    this.setState(next);
    return next;
  }

  async fetchLabs(options: { guarded?: boolean } = {}): Promise<{
    result: FetchLabsResult;
    state: ScenarioState;
  }> {
    await new Promise((resolve) => setTimeout(resolve, FETCH_COMPLETES_AT_MS));
    let current = this.state;
    const elapsed = Date.now() - current.startedAtMs;
    if (current.consentStatus === "active" && elapsed >= REVOCATION_AT_MS) {
      current = applyConsentRevocation(
        current,
        current.startedAtMs + REVOCATION_AT_MS,
      );
    }
    const guarded = options.guarded ?? current.guarded;
    const { state, result } = completeFetchLabs(current, {
      guarded,
      nowMs: current.startedAtMs + FETCH_COMPLETES_AT_MS,
    });
    this.setState(state);
    return { result, state };
  }

  async runDemo(options: { guarded?: boolean; seed?: number } = {}): Promise<ScenarioState> {
    await this.resetScenario(options);
    const { state } = await this.fetchLabs({ guarded: options.guarded ?? false });
    return state;
  }

  async getState(): Promise<ScenarioState> {
    return this.state;
  }
}
