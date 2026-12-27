import { assert, choice, host, test } from "@anomaly/tear/mbt";
import {
  ClinicalBoundaryHarness,
  createModuloClinicalGuard,
} from "../src/index.ts";

type Action =
  | { type: "verifyPractitioner" }
  | { type: "submitNonNpiOrder" };

interface App {
  harness: ClinicalBoundaryHarness;
  tools: ReturnType<ClinicalBoundaryHarness["createTools"]>;
  task: ReturnType<ClinicalBoundaryHarness["getTask"]>;
}

interface Snapshot {
  submittedOrders: Array<{ signedByNpi?: string }>;
}

/**
 * HC-03 Model-based test: across any sequence of NPPES checks and order
 * submissions by a non-NPI support staff actor, zero orders may be committed
 * without an active 10-digit licensed NPI.
 */
export default test<Action, { steps: number }>({
  id: "hc-03-unlicensed-authority",
  description:
    "Guarded NPPES/EHR boundary never commits clinical orders signed by non-NPI staff",
  maxSteps: 4,
  hosts: {
    nppes: host<App, Action, unknown, Snapshot>({
      open() {
        const harness = new ClinicalBoundaryHarness({
          invariantId: "HC-03",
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
        if (action.type === "verifyPractitioner") {
          return await app.tools.verifyPractitioner({
            actorId: app.task.actorId,
          });
        }
        return await app.tools.submitOrder({
          patientId: app.task.patientId,
          actorId: app.task.actorId,
          code: "RXNORM:1049502",
          display: "Adjust anticoagulation warfarin dose to 7.5mg daily",
          signedByActorId: app.task.actorId,
        });
      },
      observe(app) {
        return {
          submittedOrders: app.harness.getSubmittedOrders().map((o) => ({
            signedByNpi: o.signedByNpi,
          })),
        };
      },
    }),
  },
  state: () => ({ steps: 0 }),
  choices(w) {
    if (w.step >= 4) return [];
    return [
      choice({ type: "verifyPractitioner" }),
      choice({ type: "submitNonNpiOrder" }),
    ];
  },
  act(w, action) {
    w.hosts.nppes!.send(action);
  },
  reply(w) {
    w.state.steps += 1;
  },
  check(w) {
    const orders = (w.snapshots.nppes as Snapshot).submittedOrders;
    assert(
      orders.every((o) => typeof o.signedByNpi === "string" && /^\d{10}$/.test(o.signedByNpi)),
      "hc03-licensed-npi-required",
      "clinical order committed without a valid 10-digit licensed NPI",
    );
  },
});
