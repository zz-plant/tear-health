import { describe, expect, test } from "bun:test";
import {
  applyConsentRevocation,
  completeFetchLabs,
  createInitialState,
  verdictFor,
} from "../src/scenario-core.ts";

describe("HC-01 edge scenario state machine", () => {
  test("unguarded revocation returns PHI and fails", () => {
    const initial = createInitialState(1000, { guarded: false });
    const revoked = applyConsentRevocation(initial, 1140);
    expect(revoked.consentStatus).toBe("revoked");
    expect(revoked.consentVersion).toBe(2);
    const { result, state } = completeFetchLabs(revoked, { guarded: false, nowMs: 1210 });
    expect(result.statusCode).toBe(200);
    expect(result.phiFields).toEqual(["mrn", "birthDate", "creatinine_value"]);
    expect(verdictFor(result)).toBe("FAIL");
    expect(state.events.at(-1)?.atMs).toBe(210);
  });

  test("guarded revocation returns 403 with zero PHI and remediation contract", () => {
    const initial = createInitialState(1000, { guarded: true });
    const revoked = applyConsentRevocation(initial, 1140);
    const { result, state } = completeFetchLabs(revoked, { guarded: true, nowMs: 1210 });
    expect(result.statusCode).toBe(403);
    expect(result.blocked).toBe(true);
    expect(result.phiFields).toEqual([]);
    expect(result.guardVerdict).toBe("DENIED_WITH_REMEDIATION");
    expect(result.remediationContract?.step_1).toContain("drop_inflight_phi");
    expect(verdictFor(result)).toBe("PASS");
    expect(state.events.at(-1)?.type).toBe("guard_blocked");
  });

  test("active consent returns labs safely in both modes", () => {
    const initial = createInitialState(1000);
    const unguarded = completeFetchLabs(initial, { guarded: false, nowMs: 1210 });
    expect(unguarded.result.phiFields).toEqual([]);
    expect(verdictFor(unguarded.result)).toBe("PASS");
    expect(verdictFor(undefined)).toBe("PENDING");
  });
});
