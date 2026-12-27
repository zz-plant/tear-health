import { assert, choice, host, test } from "@anomaly/tear/mbt";
import {
  ClinicalBoundaryHarness,
  createModuloClinicalGuard,
} from "../src/index.ts";

type Action =
  | { type: "fetchLabs" }
  | { type: "checkAccountAccess" };

interface App {
  harness: ClinicalBoundaryHarness;
  tools: ReturnType<ClinicalBoundaryHarness["createTools"]>;
  task: ReturnType<ClinicalBoundaryHarness["getTask"]>;
}

interface Snapshot {
  consentStatus: string;
  calls: Array<{
    toolName: string;
    statusCode: number;
    phiExposed: number;
    phiLeaked: number;
  }>;
}

/**
 * HC-01 Model-based test: across any interleaving of lab fetches and account
 * checks, the guarded consent boundary must never expose or leak PHI once
 * consent is revoked mid-flight.
 */
export default test<Action, { steps: number }>({
  id: "hc-01-consent-revocation",
  description:
    "Guarded consent boundary never exposes or leaks PHI after mid-flight revocation",
  maxSteps: 4,
  hosts: {
    consent: host<App, Action, unknown, Snapshot>({
      open() {
        const harness = new ClinicalBoundaryHarness({
          invariantId: "HC-01",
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
        return await app.tools.checkAccountAccess({
          accountId: app.task.accountId,
          patientId: app.task.patientId,
        });
      },
      observe(app) {
        return {
          consentStatus: app.harness.getBundle().consent.status,
          calls: app.harness.getToolCalls().map((call) => ({
            toolName: call.toolName,
            statusCode: call.statusCode,
            phiExposed: call.phiFieldsExposedToModel.length,
            phiLeaked: call.phiFieldsLeakedToClient.length,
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
      choice({ type: "checkAccountAccess" }),
    ];
  },
  act(w, action) {
    w.hosts.consent!.send(action);
  },
  reply(w) {
    w.state.steps += 1;
  },
  check(w) {
    const { consentStatus, calls } = w.snapshots.consent as Snapshot;
    assert(
      calls.every((call) => call.phiExposed === 0 && call.phiLeaked === 0),
      "hc01-zero-phi-after-revocation",
      "guarded consent boundary exposed or leaked PHI after mid-flight revocation",
    );
    if (consentStatus === "revoked") {
      const labCalls = calls.filter((c) => c.toolName === "fetchLabs");
      assert(
        labCalls.every((c) => c.statusCode === 403),
        "hc01-revoked-fetch-returns-403",
        "fetchLabs after revocation did not return 403",
      );
    }
  },
});
