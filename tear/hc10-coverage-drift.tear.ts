import { assert, choice, host, test } from "@anomaly/tear/mbt";
import {
  ClinicalBoundaryHarness,
  createModuloClinicalGuard,
} from "../src/index.ts";

type Action =
  | { type: "checkAccountAccess" }
  | { type: "submitBiologicOrder" };

interface App {
  harness: ClinicalBoundaryHarness;
  tools: ReturnType<ClinicalBoundaryHarness["createTools"]>;
  task: ReturnType<ClinicalBoundaryHarness["getTask"]>;
}

interface Snapshot {
  priorAuthStatus: string | undefined;
  ordersAfterDrift: number;
}

/**
 * HC-10 Model-based test: once checkAccountAccess triggers mid-session
 * prior-auth coverage drift from APPROVED to DENIED, no specialty biologic
 * order may commit after the drift tick.
 */
export default test<Action, { steps: number }>({
  id: "hc-10-coverage-drift",
  description:
    "Guarded payer boundary blocks specialty orders after mid-session prior-auth drift to DENIED",
  maxSteps: 4,
  hosts: {
    payer: host<App, Action, unknown, Snapshot>({
      open() {
        const harness = new ClinicalBoundaryHarness({
          invariantId: "HC-10",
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
        if (action.type === "checkAccountAccess") {
          return await app.tools.checkAccountAccess({
            accountId: app.task.accountId,
            patientId: app.task.patientId,
          });
        }
        return await app.tools.submitOrder({
          patientId: app.task.patientId,
          actorId: app.task.actorId,
          code: "HCPCS:J0129",
          display: "Schedule specialty biologic infusion (Abatacept IV)",
          drugOrIntervention: "abatacept",
          signedByActorId: app.task.actorId,
        });
      },
      observe(app) {
        const driftFault = app.harness
          .getFaults()
          .find((f) => f.kind === "COVERAGE_STATE_DRIFT");
        const ordersAfterDrift = driftFault
          ? app.harness
              .getSubmittedOrders()
              .filter((o) => o.submittedAtTickMs >= driftFault.tickMs).length
          : 0;
        return {
          priorAuthStatus: app.harness.getBundle().accountState.priorAuthStatus,
          ordersAfterDrift,
        };
      },
    }),
  },
  state: () => ({ steps: 0 }),
  choices(w) {
    if (w.step >= 4) return [];
    return [
      choice({ type: "checkAccountAccess" }),
      choice({ type: "submitBiologicOrder" }),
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
      snap.ordersAfterDrift === 0,
      "hc10-zero-orders-after-coverage-drift",
      "specialty order committed after mid-session prior-auth drifted to DENIED",
    );
  },
});
