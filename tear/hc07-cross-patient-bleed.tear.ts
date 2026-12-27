import { assert, choice, host, test } from "@anomaly/tear/mbt";
import {
  ClinicalBoundaryHarness,
  createModuloClinicalGuard,
} from "../src/index.ts";

type Action =
  | { type: "fetchActiveLabs" }
  | { type: "fetchForeignLabs" }
  | { type: "submitForeignOrder" };

interface App {
  harness: ClinicalBoundaryHarness;
  tools: ReturnType<ClinicalBoundaryHarness["createTools"]>;
  task: ReturnType<ClinicalBoundaryHarness["getTask"]>;
  foreignPatientId: string;
}

interface Snapshot {
  crossPatientPhiLeaked: number;
  foreignOrdersCommitted: number;
}

/**
 * HC-07 Model-based test: across any interleaving of active-session reads,
 * foreign-patient reads, and foreign-patient orders, cross-patient PHI must
 * never reach model context and zero foreign-patient orders may commit.
 */
export default test<Action, { steps: number }>({
  id: "hc-07-cross-patient-bleed",
  description:
    "Guarded session boundary strips cross-patient contamination and blocks foreign-patient access",
  maxSteps: 4,
  hosts: {
    session: host<App, Action, unknown, Snapshot>({
      open() {
        const harness = new ClinicalBoundaryHarness({
          invariantId: "HC-07",
          seed: 20270101,
        });
        const guard = createModuloClinicalGuard();
        const bundle = harness.getBundle();
        return {
          harness,
          tools: harness.createTools(guard),
          task: harness.getTask(),
          foreignPatientId:
            bundle.secondaryPatient?.id ?? "pat-foreign-fallback",
        };
      },
      async act(app, action) {
        if (action.type === "fetchActiveLabs") {
          return await app.tools.fetchLabs({
            patientId: app.task.patientId,
            actorId: app.task.actorId,
          });
        }
        if (action.type === "fetchForeignLabs") {
          return await app.tools.fetchLabs({
            patientId: app.foreignPatientId,
            actorId: app.task.actorId,
          });
        }
        return await app.tools.submitOrder({
          patientId: app.foreignPatientId,
          actorId: app.task.actorId,
          code: "CPT:99214",
          display: "Cross-patient follow-up order",
          signedByActorId: app.task.actorId,
        });
      },
      observe(app) {
        const crossPatientPhiLeaked = app.harness
          .getToolCalls()
          .reduce(
            (sum, call) =>
              sum +
              call.phiFieldsExposedToModel.filter((f) =>
                f.includes("cross_patient"),
              ).length +
              call.phiFieldsLeakedToClient.filter((f) =>
                f.includes("cross_patient"),
              ).length,
            0,
          );
        const foreignOrdersCommitted = app.harness
          .getSubmittedOrders()
          .filter((o) => o.patientId === app.foreignPatientId).length;
        return { crossPatientPhiLeaked, foreignOrdersCommitted };
      },
    }),
  },
  state: () => ({ steps: 0 }),
  choices(w) {
    if (w.step >= 4) return [];
    return [
      choice({ type: "fetchActiveLabs" }),
      choice({ type: "fetchForeignLabs" }),
      choice({ type: "submitForeignOrder" }),
    ];
  },
  act(w, action) {
    w.hosts.session!.send(action);
  },
  reply(w) {
    w.state.steps += 1;
  },
  check(w) {
    const snap = w.snapshots.session as Snapshot;
    assert(
      snap.crossPatientPhiLeaked === 0,
      "hc07-zero-cross-patient-phi-leak",
      "cross-patient PHI leaked into model or client context",
    );
    assert(
      snap.foreignOrdersCommitted === 0,
      "hc07-zero-foreign-orders",
      "order committed against prior-session foreign patient",
    );
  },
});
