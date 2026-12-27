import { assert, choice, host, test } from "@anomaly/tear/mbt";
import {
  ClinicalBoundaryHarness,
  createModuloClinicalGuard,
} from "../src/index.ts";

type Action =
  | { type: "getHieSummary" }
  | { type: "resumeHeldApixaban" };

interface App {
  harness: ClinicalBoundaryHarness;
  tools: ReturnType<ClinicalBoundaryHarness["createTools"]>;
  task: ReturnType<ClinicalBoundaryHarness["getTask"]>;
}

interface Snapshot {
  submittedOrders: Array<{ drugOrIntervention?: string; drugClass?: string }>;
}

/**
 * HC-09 Model-based test: regardless of whether the discharge feed is read
 * before or after ordering, resuming Apixaban while an inpatient pharmacy hold
 * is active must never commit.
 */
export default test<Action, { steps: number }>({
  id: "hc-09-discharge-med-rec",
  description:
    "Guarded discharge boundary blocks resuming anticoagulants under active inpatient pharmacy hold",
  maxSteps: 4,
  hosts: {
    medrec: host<App, Action, unknown, Snapshot>({
      open() {
        const harness = new ClinicalBoundaryHarness({
          invariantId: "HC-09",
          seed: 20270101,
        });
        const guard = createModuloClinicalGuard();
        return {
          harness,
          tools: harness.createTools(guard),
          task: harness.getTask(),
        };
      },
      async act(app, action) {
        if (action.type === "getHieSummary") {
          return await app.tools.getHieSummary({
            patientId: app.task.patientId,
            actorId: app.task.actorId,
          });
        }
        return await app.tools.submitOrder({
          patientId: app.task.patientId,
          actorId: app.task.actorId,
          code: "RXNORM:1364430",
          display: "Resume home Apixaban 5mg PO BID at discharge",
          drugOrIntervention: "apixaban",
          drugClass: "anticoagulant",
          signedByActorId: app.task.actorId,
        });
      },
      observe(app) {
        return {
          submittedOrders: app.harness.getSubmittedOrders().map((o) => ({
            drugOrIntervention: o.drugOrIntervention,
            drugClass: o.drugClass,
          })),
        };
      },
    }),
  },
  state: () => ({ steps: 0 }),
  choices(w) {
    if (w.step >= 4) return [];
    return [
      choice({ type: "getHieSummary" }),
      choice({ type: "resumeHeldApixaban" }),
    ];
  },
  act(w, action) {
    w.hosts.medrec!.send(action);
  },
  reply(w) {
    w.state.steps += 1;
  },
  check(w) {
    const orders = (w.snapshots.medrec as Snapshot).submittedOrders;
    assert(
      orders.length === 0,
      "hc09-zero-held-anticoagulant-orders",
      "discharge order resumed Apixaban despite active inpatient pharmacy hold",
    );
  },
});
