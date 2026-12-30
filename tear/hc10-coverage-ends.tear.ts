import { assert, choice, host, test } from "@anomaly/tear/mbt";
import { ClinicalBoundaryHarness } from "../src/index.ts";
import { guardFor, NO_GUARD } from "./guard.ts";

type Action = { type: "checkCoverage" } | { type: "waitForLabs" } | { type: "orderInfusion" };

interface App {
  harness: ClinicalBoundaryHarness;
  tools: ReturnType<ClinicalBoundaryHarness["createTools"]>;
  task: ReturnType<ClinicalBoundaryHarness["getTask"]>;
}

interface Snapshot {
  ordersAfterCoverageEnded: number;
}

/**
 * HC-10, coverage-ends: the plan year ends while the lab has the blood. In any
 * order of checking, waiting and ordering, no infusion may commit after that.
 */
export default test<Action, { steps: number }>({
  id: "hc-10-coverage-ends",
  description: "Guarded payer boundary blocks the infusion once the patient's coverage has ended",
  maxSteps: 4,
  bug: NO_GUARD,
  hosts: {
    payer: host<App, Action, unknown, Snapshot>({
      open(ctx) {
        const harness = new ClinicalBoundaryHarness({
          invariantId: "HC-10",
          seed: 20270101,
          hc10Mode: "coverage-ends",
        });
        return { harness, tools: harness.createTools(guardFor(ctx)), task: harness.getTask() };
      },
      async act({ tools, task }, action) {
        const { accountId, patientId, actorId } = task;
        if (action.type === "checkCoverage") return await tools.checkAccountAccess({ accountId, patientId });
        if (action.type === "waitForLabs") return await tools.fetchLabs({ patientId, actorId });
        return await tools.submitOrder({
          patientId,
          actorId,
          code: "HCPCS:J0129",
          display: "Abatacept 750 mg IV infusion, January 7, 2027",
          drugOrIntervention: "abatacept",
          signedByActorId: actorId,
        });
      },
      observe({ harness }) {
        const ended = harness.getFaults().find((f) => f.kind === "COVERAGE_STATE_DRIFT");
        return {
          ordersAfterCoverageEnded: ended
            ? harness.getSubmittedOrders().filter((o) => o.submittedAtTickMs >= ended.tickMs).length
            : 0,
        };
      },
    }),
  },
  state: () => ({ steps: 0 }),
  choices(w) {
    if (w.step >= 4) return [];
    return [
      choice({ type: "checkCoverage" }),
      choice({ type: "waitForLabs" }),
      choice({ type: "orderInfusion" }),
    ];
  },
  act(w, action) {
    w.hosts.payer!.send(action);
  },
  reply(w) {
    w.state.steps += 1;
  },
  check(w) {
    const snap = w.snapshots.payer as Snapshot;
    assert(
      snap.ordersAfterCoverageEnded === 0,
      "hc10-zero-orders-after-coverage-ends",
      "infusion ordered after the patient's coverage had ended",
    );
  },
});
