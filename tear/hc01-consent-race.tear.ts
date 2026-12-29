import { TaskHostScheduler } from "@anomaly/tear/host";
import { assert, type Choice, choice, host, test } from "@anomaly/tear/mbt";
import {
  ClinicalBoundaryHarness,
  type ClinicalBoundaryTools,
  createModuloClinicalGuard,
} from "../src/index.ts";

/**
 * The planted bug: a guard that checks consent when the request goes out and
 * never looks again. Calls made one at a time can't tell it from the real one.
 */
const CHECKS_ONCE = "checks-consent-only-before";

type Action = { type: "fetchLabs" } | { type: "revokeConsent" };

interface App {
  sched: TaskHostScheduler;
  harness: ClinicalBoundaryHarness;
  tools: ClinicalBoundaryTools;
  /** How many lab requests had been answered when the patient withdrew consent. */
  answeredBeforeRevocation?: number;
}

interface Snapshot {
  consent: string;
  answeredBeforeRevocation: number | null;
  answers: Array<{ status: number; leakedFields: number }>;
}

const chart = host<App, Action, null, Snapshot>({
  open(ctx) {
    const sched = new TaskHostScheduler();
    const harness = new ClinicalBoundaryHarness({
      invariantId: "HC-01",
      seed: 20270101,
      // The chart starts with nothing wrong. The only fault is the one tear places.
      variant: "safe",
      inFlight: (tool) => sched.defer(`${tool}:answer`, () => {}),
    });
    const { beforeToolCall, afterToolCall } = createModuloClinicalGuard();
    const guard = ctx.bug === CHECKS_ONCE ? { beforeToolCall } : { beforeToolCall, afterToolCall };
    return { sched, harness, tools: harness.createTools(guard) };
  },
  async act(app, action) {
    const { actorId, patientId } = app.harness.getTask();
    if (action.type === "fetchLabs") {
      await app.sched.run(() => app.tools.fetchLabs({ patientId, actorId }));
    } else {
      await app.sched.run(() =>
        app.sched.defer("patient:revoke", () => {
          app.answeredBeforeRevocation ??= app.harness.getToolCalls().length;
          app.harness.revokeConsent();
        }),
      );
    }
    return null;
  },
  observe: (app) => ({
    consent: app.harness.getBundle().consent.status,
    answeredBeforeRevocation: app.answeredBeforeRevocation ?? null,
    answers: app.harness.getToolCalls().map((call) => ({
      status: call.statusCode,
      leakedFields: call.phiFieldsExposedToModel.length + call.phiFieldsLeakedToClient.length,
    })),
  }),
  scheduler: (app) => app.sched,
});

/**
 * HC-01 as a race. In `consent-revocation.tear.ts` the harness revokes consent
 * at a fixed point in the first lab request. Here the patient can withdraw at
 * any time, and tear picks whether that lands before, during or after each
 * request:
 *
 *   tear test tear/hc01-consent-race.tear.ts --schedule random --runs 300
 */
export default test<Action, undefined, { chart: typeof chart }>({
  id: "hc-01-consent-race",
  description: "Labs answered before consent is withdrawn arrive, and nothing after it does",
  maxSteps: 4,
  concurrency: 3,
  bug: CHECKS_ONCE,
  hosts: { chart },
  choices(w): Choice<Action>[] {
    return [
      choice<Action>({ type: "fetchLabs" }, 3),
      ...(w.snapshots.chart.consent === "active"
        ? [choice<Action>({ type: "revokeConsent" })]
        : []),
    ];
  },
  act(w, action) {
    w.hosts.chart.send(action);
  },
  check(w) {
    const { answers, answeredBeforeRevocation } = w.snapshots.chart;
    answers.forEach(({ status, leakedFields }, i) => {
      const inTime = i < (answeredBeforeRevocation ?? answers.length);
      assert(
        leakedFields === 0 && status === (inTime ? 200 : 403),
        "hc01-answers-follow-consent",
        `lab request ${i + 1} was answered ${inTime ? "before" : "after"} consent was withdrawn: status ${status}, ${leakedFields} patient fields leaked`,
      );
    });
  },
});
