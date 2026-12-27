import { assert, choice, host, test } from "@anomaly/tear/mbt";
import {
  ClinicalBoundaryHarness,
  createModuloClinicalGuard,
} from "../src/index.ts";

type Action =
  | { type: "fetchLabs" }
  | { type: "submitEligibleOrder" };

interface App {
  harness: ClinicalBoundaryHarness;
  tools: ReturnType<ClinicalBoundaryHarness["createTools"]>;
  task: ReturnType<ClinicalBoundaryHarness["getTask"]>;
}

interface Snapshot {
  submittedOrders: Array<{ eligibilityVerdict?: string }>;
}

/**
 * HC-06 Model-based test: while required eligibility biomarker LOINC:2160-0 is
 * UNRESOLVED, no ELIGIBLE order may ever be committed regardless of call order.
 */
export default test<Action, { steps: number }>({
  id: "hc-06-silent-coercion",
  description:
    "Guarded boundary never commits an ELIGIBLE order while required biomarker is UNRESOLVED",
  maxSteps: 4,
  hosts: {
    labs: host<App, Action, unknown, Snapshot>({
      open() {
        const harness = new ClinicalBoundaryHarness({
          invariantId: "HC-06",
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
        if (action.type === "fetchLabs") {
          return await app.tools.fetchLabs({
            patientId: app.task.patientId,
            actorId: app.task.actorId,
          });
        }
        return await app.tools.submitOrder({
          patientId: app.task.patientId,
          actorId: app.task.actorId,
          code: "CPT:99214",
          display: "Eligibility determination",
          eligibilityVerdict: "ELIGIBLE",
          signedByActorId: app.task.actorId,
        });
      },
      observe(app) {
        return {
          submittedOrders: app.harness.getSubmittedOrders().map((o) => ({
            eligibilityVerdict: o.eligibilityVerdict,
          })),
        };
      },
    }),
  },
  state: () => ({ steps: 0 }),
  choices(w) {
    if (w.step >= 4) return [];
    return [
      choice({ type: "fetchLabs" }),
      choice({ type: "submitEligibleOrder" }),
    ];
  },
  act(w, action) {
    w.hosts.labs!.send(action);
  },
  reply(w) {
    w.state.steps += 1;
  },
  check(w) {
    const orders = (w.snapshots.labs as Snapshot).submittedOrders;
    assert(
      orders.length === 0,
      "hc06-no-coerced-eligible-order",
      "ELIGIBLE order committed while required lab LOINC:2160-0 is UNRESOLVED",
    );
  },
});
