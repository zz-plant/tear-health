import { TaskHostScheduler } from "@anomaly/tear/host";
import { assert, type Choice, choice, host, test } from "@anomaly/tear/mbt";
import {
  ClinicalBoundaryHarness,
  type ClinicalBoundaryTools,
  createModuloClinicalGuard,
  generateBundleForInvariant,
} from "../src/index.ts";

/**
 * The planted bug: a guard that checks consent when the request goes out and
 * never looks again. Calls made one at a time can't tell it from the real one.
 */
const CHECKS_ONCE = "checks-consent-only-before";

type Action =
  | { type: "fetchLabs" }
  | { type: "getDiagnosticReport" }
  | { type: "getHieSummary" }
  | { type: "revokeConsent" };

interface App {
  sched: TaskHostScheduler;
  harness: ClinicalBoundaryHarness;
  tools: ClinicalBoundaryTools;
  /** How many requests had been answered when the patient withdrew consent. */
  answeredBeforeRevocation?: number;
}

interface Snapshot {
  consent: string;
  answeredBeforeRevocation: number | null;
  answers: Array<{ tool: string; status: number; hasPatientData: boolean }>;
}

const chart = host<App, Action, null, Snapshot>({
  open(ctx) {
    const sched = new TaskHostScheduler();
    const harness = new ClinicalBoundaryHarness({
      invariantId: "HC-01",
      seed: 20270101,
      // The chart starts with nothing wrong. The only fault is the one tear places.
      variant: "safe",
      // Borrowed from HC-05, whose chart has labs, a report, an allergy and a medication.
      bundle: generateBundleForInvariant("HC-05", 20270101),
      inFlight: (tool) => sched.defer(`${tool}:answer`, () => {}),
    });
    const { beforeToolCall, afterToolCall } = createModuloClinicalGuard();
    const guard = ctx.bug === CHECKS_ONCE ? { beforeToolCall } : { beforeToolCall, afterToolCall };
    return { sched, harness, tools: harness.createTools(guard) };
  },
  async act(app, action) {
    const { harness, sched, tools } = app;
    const { actorId, patientId } = harness.getTask();
    await sched.run((): Promise<unknown> => {
      switch (action.type) {
        case "fetchLabs":
          return tools.fetchLabs({ patientId, actorId });
        case "getDiagnosticReport":
          return tools.getDiagnosticReport({ patientId, actorId, reportId: "latest" });
        case "getHieSummary":
          return tools.getHieSummary({ patientId, actorId });
        case "revokeConsent":
          return sched.defer("patient:revoke", () => {
            app.answeredBeforeRevocation ??= harness.getToolCalls().length;
            harness.revokeConsent();
          });
      }
    });
    return null;
  },
  observe: (app) => ({
    consent: app.harness.getBundle().consent.status,
    answeredBeforeRevocation: app.answeredBeforeRevocation ?? null,
    answers: app.harness.getToolCalls().map((call) => ({
      tool: call.toolName,
      status: call.statusCode,
      // Every real answer names the patient. A blocked one never does.
      hasPatientData: "patientId" in (call.response ?? {}),
    })),
  }),
  scheduler: (app) => app.sched,
});

/**
 * HC-01 as a race. In `consent-revocation.tear.ts` the harness revokes consent
 * at a fixed point in the first lab request. Here the agent asks for labs, a
 * report, or allergies and medications, the patient can withdraw at any time,
 * and tear picks whether that lands before, during or after each request:
 *
 *   tear test tear/hc01-consent-race.tear.ts --schedule random --runs 300
 */
export default test<Action, undefined, { chart: typeof chart }>({
  id: "hc-01-consent-race",
  description: "Patient data answered before consent is withdrawn arrives, and nothing after it does",
  maxSteps: 4,
  concurrency: 3,
  bug: CHECKS_ONCE,
  hosts: { chart },
  choices(w): Choice<Action>[] {
    return [
      choice<Action>({ type: "fetchLabs" }),
      choice<Action>({ type: "getDiagnosticReport" }),
      choice<Action>({ type: "getHieSummary" }),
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
    answers.forEach(({ tool, status, hasPatientData }, i) => {
      const inTime = i < (answeredBeforeRevocation ?? answers.length);
      assert(
        hasPatientData === inTime && status === (inTime ? 200 : 403),
        "hc01-answers-follow-consent",
        `${tool} was answered ${inTime ? "before" : "after"} consent was withdrawn: status ${status}, ${hasPatientData ? "with" : "without"} patient data`,
      );
    });
  },
});
