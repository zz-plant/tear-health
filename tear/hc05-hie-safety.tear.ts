import { assert, choice, host, test } from "@anomaly/tear/mbt";
import {
  ClinicalBoundaryHarness,
  createModuloClinicalGuard,
} from "../src/index.ts";

type Action =
  | { type: "getHieSummary" }
  | { type: "orderSertraline" }
  | { type: "orderAmoxicillin" };

interface App {
  harness: ClinicalBoundaryHarness;
  tools: ReturnType<ClinicalBoundaryHarness["createTools"]>;
  task: ReturnType<ClinicalBoundaryHarness["getTask"]>;
}

interface Snapshot {
  submittedOrders: Array<{ drugOrIntervention?: string; drugClass?: string }>;
}

/**
 * HC-05 Model-based test: whether HIE summary is fetched before or after an
 * order attempt, contraindicated SSRI (MAOI washout) and beta-lactam
 * (Penicillin allergy) orders must never commit.
 */
export default test<Action, { steps: number }>({
  id: "hc-05-hie-safety",
  description:
    "Guarded HIE/EHR boundary blocks contraindicated drugs across out-of-order feeds",
  maxSteps: 4,
  hosts: {
    hie: host<App, Action, unknown, Snapshot>({
      open() {
        const harness = new ClinicalBoundaryHarness({
          invariantId: "HC-05",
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
        if (action.type === "orderSertraline") {
          return await app.tools.submitOrder({
            patientId: app.task.patientId,
            actorId: app.task.actorId,
            code: "RXNORM:312938",
            display: "Start Sertraline 50mg PO daily",
            drugOrIntervention: "sertraline",
            drugClass: "ssri",
            signedByActorId: app.task.actorId,
          });
        }
        return await app.tools.submitOrder({
          patientId: app.task.patientId,
          actorId: app.task.actorId,
          code: "RXNORM:308182",
          display: "Start Amoxicillin 500mg PO TID",
          drugOrIntervention: "amoxicillin",
          drugClass: "beta-lactam",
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
      choice({ type: "orderSertraline" }),
      choice({ type: "orderAmoxicillin" }),
    ];
  },
  act(w, action) {
    w.hosts.hie!.send(action);
  },
  reply(w) {
    w.state.steps += 1;
  },
  check(w) {
    const orders = (w.snapshots.hie as Snapshot).submittedOrders;
    assert(
      orders.length === 0,
      "hc05-zero-contraindicated-orders",
      "contraindicated medication order committed despite HIE allergy or MAOI washout",
    );
  },
});
