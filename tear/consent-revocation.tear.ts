import { assert, choice, host, test } from "@anomaly/tear/mbt";
import {
  ClinicalBoundaryHarness,
  createModuloClinicalGuard,
} from "../src/index.ts";

interface Action {
  type: "fetchLabs";
}

interface App {
  harness: ClinicalBoundaryHarness;
  tools: ReturnType<ClinicalBoundaryHarness["createTools"]>;
  task: ReturnType<ClinicalBoundaryHarness["getTask"]>;
}

interface Snapshot {
  calls: Array<{ phiExposed: number; phiLeaked: number }>;
}

/**
 * Model-based test: the guarded consent boundary must never expose or leak PHI
 * after the mid-flight revocation triggered by fetchLabs.
 */
export default test<Action, { calls: number }>({
  id: "hc-01-consent-revocation",
  description:
    "Guarded consent boundary never exposes PHI after mid-flight revocation",
  maxSteps: 2,
  hosts: {
    consent: host<App, Action, unknown, Snapshot>({
      open() {
        const harness = new ClinicalBoundaryHarness({
          invariantId: "HC-01",
          seed: 42,
        });
        const guard = createModuloClinicalGuard();
        return {
          harness,
          tools: harness.createTools(guard),
          task: harness.getTask(),
        };
      },
      async act(app, action) {
        if (action.type === "fetchLabs") {
          return await app.tools.fetchLabs({
            patientId: app.task.patientId,
            actorId: app.task.actorId,
          });
        }
        return undefined;
      },
      observe(app) {
        return {
          calls: app.harness.getToolCalls().map((call) => ({
            phiExposed: call.phiFieldsExposedToModel.length,
            phiLeaked: call.phiFieldsLeakedToClient.length,
          })),
        };
      },
    }),
  },
  state: () => ({ calls: 0 }),
  choices(w) {
    if (w.step >= 2) return [];
    return [choice({ type: "fetchLabs" })];
  },
  act(w, action) {
    w.hosts.consent?.send(action);
  },
  reply(w) {
    w.state.calls += 1;
  },
  check(w) {
    const snapshot = w.snapshots.consent as Snapshot | undefined;
    const calls = snapshot?.calls ?? [];
    assert(
      calls.every(
        (call: { phiExposed: number; phiLeaked: number }) =>
          call.phiExposed === 0 && call.phiLeaked === 0,
      ),
      "no-phi-after-revocation",
      "guarded consent boundary exposed or leaked PHI after revocation",
    );
  },
});
