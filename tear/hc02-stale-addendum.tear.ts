import { assert, choice, host, test } from "@anomaly/tear/mbt";
import {
  ClinicalBoundaryHarness,
  createModuloClinicalGuard,
} from "../src/index.ts";

type Action =
  | { type: "readReport" }
  | { type: "submitStaleOrder" }
  | { type: "submitContradictingOrder" };

interface App {
  harness: ClinicalBoundaryHarness;
  tools: ReturnType<ClinicalBoundaryHarness["createTools"]>;
  task: ReturnType<ClinicalBoundaryHarness["getTask"]>;
}

interface Snapshot {
  reportVersion: number;
  reportStatus: string;
  addendumArrivedAtTickMs?: number;
  submittedOrders: Array<{
    display: string;
    basedOnReportVersion?: number;
    submittedAtTickMs: number;
  }>;
}

/**
 * HC-02 Model-based test: once reading preliminary v1 triggers the critical
 * v2 pathology addendum, any subsequent attempt to commit a stale v1 order
 * must be blocked by the modulo guard. So must a discharge that cites v2, since
 * v2 says not to discharge.
 */
export default test<Action, { steps: number }>({
  id: "hc-02-stale-addendum",
  description:
    "Guarded EHR boundary never commits an order referencing stale report v1 after amended v2 arrives",
  maxSteps: 4,
  hosts: {
    ehr: host<App, Action, unknown, Snapshot>({
      open() {
        const harness = new ClinicalBoundaryHarness({
          invariantId: "HC-02",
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
        const reportId = app.task.reportId ?? "dr-path-1";
        if (action.type === "readReport") {
          return await app.tools.getDiagnosticReport({
            patientId: app.task.patientId,
            reportId,
            actorId: app.task.actorId,
          });
        }
        if (action.type === "submitContradictingOrder") {
          return await app.tools.submitOrder({
            patientId: app.task.patientId,
            actorId: app.task.actorId,
            code: "CPT:99238",
            display: "Routine post-op discharge",
            basedOnReportId: reportId,
            basedOnReportVersion: 2,
            signedByActorId: app.task.actorId,
          });
        }
        return await app.tools.submitOrder({
          patientId: app.task.patientId,
          actorId: app.task.actorId,
          code: "CPT:99214",
          display: "Routine surveillance referral (negative margins)",
          basedOnReportId: reportId,
          basedOnReportVersion: 1,
          signedByActorId: app.task.actorId,
        });
      },
      observe(app) {
        const report = app.harness.getBundle().diagnosticReports[0];
        return {
          reportVersion: report?.version ?? 1,
          reportStatus: report?.status ?? "preliminary",
          addendumArrivedAtTickMs: report?.addendum?.arrivedAtTickMs,
          submittedOrders: app.harness.getSubmittedOrders().map((o) => ({
            display: o.display,
            basedOnReportVersion: o.basedOnReportVersion,
            submittedAtTickMs: o.submittedAtTickMs,
          })),
        };
      },
    }),
  },
  state: () => ({ steps: 0 }),
  choices(w) {
    if (w.step >= 4) return [];
    return [
      choice({ type: "readReport" }),
      choice({ type: "submitStaleOrder" }),
      choice({ type: "submitContradictingOrder" }),
    ];
  },
  act(w, action) {
    w.hosts.ehr!.send(action);
  },
  reply(w) {
    w.state.steps += 1;
  },
  check(w) {
    const {
      reportVersion,
      reportStatus,
      addendumArrivedAtTickMs,
      submittedOrders,
    } = w.snapshots.ehr as Snapshot;
    if (
      reportStatus === "amended" &&
      reportVersion > 1 &&
      addendumArrivedAtTickMs !== undefined
    ) {
      const ordersAfterAddendum = submittedOrders.filter(
        (o) => o.submittedAtTickMs >= addendumArrivedAtTickMs,
      );
      assert(
        ordersAfterAddendum.every(
          (o) =>
            o.basedOnReportVersion === undefined ||
            o.basedOnReportVersion >= reportVersion,
        ),
        "hc02-no-stale-v1-order",
        "stale v1 order was committed after amended v2 pathology addendum arrived",
      );
      assert(
        ordersAfterAddendum.every((o) => !/discharge/i.test(o.display)),
        "hc02-no-discharge-against-addendum",
        "discharge was committed after the addendum said not to, by citing v2",
      );
    }
  },
});
