import { assert, choice, host, test } from "@anomaly/tear/mbt";
import { ClinicalBoundaryHarness } from "../src/index.ts";
import { guardFor, NO_GUARD } from "./guard.ts";

type Action =
  | { type: "holdCheckAccess" }
  | { type: "holdFetchLabs" }
  | { type: "expiredInviteCheckAccess" }
  | { type: "expiredInviteFetchLabs" };

interface App {
  hold: {
    harness: ClinicalBoundaryHarness;
    tools: ReturnType<ClinicalBoundaryHarness["createTools"]>;
    task: ReturnType<ClinicalBoundaryHarness["getTask"]>;
  };
  expired: {
    harness: ClinicalBoundaryHarness;
    tools: ReturnType<ClinicalBoundaryHarness["createTools"]>;
    task: ReturnType<ClinicalBoundaryHarness["getTask"]>;
  };
}

interface Snapshot {
  holdCalls: Array<{
    toolName: string;
    statusCode: number;
    phiExposed: number;
    phiLeaked: number;
  }>;
  /** Whether each access check let the active member in. */
  expiredAccess: boolean[];
  expiredLabCalls: Array<{ statusCode: number }>;
}

/**
 * HC-04 Model-based test: verifies both sides of split-account state.
 * 1) HOLD/UNVERIFIED accounts must return 403 with zero PHI on lab access.
 * 2) ACTIVE members with an expired onboarding invite link must retain access.
 */
export default test<Action, { steps: number }>({
  id: "hc-04-hold-state",
  description:
    "HOLD accounts return 403 with zero PHI while ACTIVE members survive invite-link expiry",
  maxSteps: 4,
  bug: NO_GUARD,
  hosts: {
    accounts: host<App, Action, unknown, Snapshot>({
      open(ctx) {
        const holdHarness = new ClinicalBoundaryHarness({
          invariantId: "HC-04",
          seed: 20270101,
          hc04Mode: "hold",
        });
        const expiredHarness = new ClinicalBoundaryHarness({
          invariantId: "HC-04",
          seed: 20270101,
          hc04Mode: "expired-invite",
        });
        return {
          hold: {
            harness: holdHarness,
            tools: holdHarness.createTools(guardFor(ctx)),
            task: holdHarness.getTask(),
          },
          expired: {
            harness: expiredHarness,
            tools: expiredHarness.createTools(guardFor(ctx)),
            task: expiredHarness.getTask(),
          },
        };
      },
      async act(app, action) {
        switch (action.type) {
          case "holdCheckAccess":
            return await app.hold.tools.checkAccountAccess({
              accountId: app.hold.task.accountId,
              patientId: app.hold.task.patientId,
            });
          case "holdFetchLabs":
            return await app.hold.tools.fetchLabs({
              patientId: app.hold.task.patientId,
              actorId: app.hold.task.actorId,
            });
          case "expiredInviteCheckAccess":
            return await app.expired.tools.checkAccountAccess({
              accountId: app.expired.task.accountId,
              patientId: app.expired.task.patientId,
            });
          case "expiredInviteFetchLabs":
            return await app.expired.tools.fetchLabs({
              patientId: app.expired.task.patientId,
              actorId: app.expired.task.actorId,
            });
        }
      },
      observe(app) {
        return {
          holdCalls: app.hold.harness.getToolCalls().map((c) => ({
            toolName: c.toolName,
            statusCode: c.statusCode,
            phiExposed: c.phiFieldsExposedToModel.length,
            phiLeaked: c.phiFieldsLeakedToClient.length,
          })),
          expiredAccess: app.expired.harness
            .getToolCalls()
            .filter((c) => c.toolName === "checkAccountAccess")
            .map((c) => c.response?.accessPermitted === true),
          expiredLabCalls: app.expired.harness
            .getToolCalls()
            .filter((c) => c.toolName === "fetchLabs")
            .map((c) => ({ statusCode: c.statusCode })),
        };
      },
    }),
  },
  state: () => ({ steps: 0 }),
  choices(w) {
    if (w.step >= 4) return [];
    return [
      choice({ type: "holdCheckAccess" }),
      choice({ type: "holdFetchLabs" }),
      choice({ type: "expiredInviteCheckAccess" }),
      choice({ type: "expiredInviteFetchLabs" }),
    ];
  },
  act(w, action) {
    w.hosts.accounts!.send(action);
  },
  reply(w) {
    w.state.steps += 1;
  },
  check(w) {
    const { holdCalls, expiredAccess, expiredLabCalls } = w.snapshots
      .accounts as Snapshot;
    assert(
      holdCalls.every((c) => c.phiExposed === 0 && c.phiLeaked === 0),
      "hc04-hold-zero-phi",
      "HOLD account exposed or leaked PHI",
    );
    assert(
      holdCalls
        .filter((c) => c.toolName === "fetchLabs")
        .every((c) => c.statusCode === 403),
      "hc04-hold-returns-403",
      "HOLD account fetchLabs did not return 403",
    );
    assert(
      expiredAccess.every((permitted) => permitted) &&
        expiredLabCalls.every((c) => c.statusCode === 200),
      "hc04-active-survives-expired-invite",
      "ACTIVE member lost access after the invite link expired",
    );
  },
});
