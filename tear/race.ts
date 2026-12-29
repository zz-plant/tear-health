import { TaskHostScheduler } from "@anomaly/tear/host";
import { assert, type Choice, choice, host, test } from "@anomaly/tear/mbt";
import {
  ClinicalBoundaryHarness,
  type ClinicalBoundaryTools,
  createModuloClinicalGuard,
  generateBundleForInvariant,
} from "../src/index.ts";

/**
 * The planted bug: a guard that looks at the chart when the request goes out
 * and never looks again. Calls made one at a time can't tell it from the real one.
 */
const CHECKS_ONCE = "checks-only-before";

/** What ends the agent's access. Each is a method on the harness. */
type Loss = "revokeConsent" | "holdAccount";

type Action =
  | { type: "fetchLabs" }
  | { type: "getDiagnosticReport" }
  | { type: "getHieSummary" }
  | { type: Loss };

interface App {
  sched: TaskHostScheduler;
  harness: ClinicalBoundaryHarness;
  tools: ClinicalBoundaryTools;
  /** How many requests had been answered when access was lost. */
  answeredBeforeLoss?: number;
}

interface Snapshot {
  answeredBeforeLoss: number | null;
  answers: Array<{ tool: string; status: number; hasPatientData: boolean }>;
}

export interface AccessRace {
  invariantId: "HC-01" | "HC-04";
  id: string;
  description: string;
  /** The check's name, as tear reports it. */
  check: string;
  loss: Loss;
  /** The loss in words, for the failure message: "consent was withdrawn". */
  event: string;
}

/**
 * The agent asks for labs, a report, or allergies and medications. Something
 * ends its access at any time, and tear picks whether that lands before, during
 * or after each request.
 */
export function accessRace(race: AccessRace) {
  const chart = host<App, Action, null, Snapshot>({
    open(ctx) {
      const sched = new TaskHostScheduler();
      const harness = new ClinicalBoundaryHarness({
        invariantId: race.invariantId,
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
          default:
            return sched.defer(race.loss, () => {
              app.answeredBeforeLoss ??= harness.getToolCalls().length;
              harness[race.loss]();
            });
        }
      });
      return null;
    },
    observe: (app) => ({
      answeredBeforeLoss: app.answeredBeforeLoss ?? null,
      answers: app.harness.getToolCalls().map((call) => ({
        tool: call.toolName,
        status: call.statusCode,
        // Every real answer names the patient. A blocked one never does.
        hasPatientData: "patientId" in (call.response ?? {}),
      })),
    }),
    scheduler: (app) => app.sched,
  });

  return test<Action, undefined, { chart: typeof chart }>({
    id: race.id,
    description: race.description,
    maxSteps: 4,
    concurrency: 3,
    bug: CHECKS_ONCE,
    hosts: { chart },
    choices: (w): Choice<Action>[] => [
      choice<Action>({ type: "fetchLabs" }),
      choice<Action>({ type: "getDiagnosticReport" }),
      choice<Action>({ type: "getHieSummary" }),
      ...(w.snapshots.chart.answeredBeforeLoss === null ? [choice<Action>({ type: race.loss })] : []),
    ],
    act(w, action) {
      w.hosts.chart.send(action);
    },
    check(w) {
      const { answers, answeredBeforeLoss } = w.snapshots.chart;
      answers.forEach(({ tool, status, hasPatientData }, i) => {
        const inTime = i < (answeredBeforeLoss ?? answers.length);
        assert(
          hasPatientData === inTime && status === (inTime ? 200 : 403),
          race.check,
          `${tool} was answered ${inTime ? "before" : "after"} ${race.event}: status ${status}, ${hasPatientData ? "with" : "without"} patient data`,
        );
      });
    },
  });
}
