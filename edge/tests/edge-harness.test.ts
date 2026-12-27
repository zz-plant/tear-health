import { describe, expect, test } from "bun:test";
import {
  EDGE_TASK,
  createEdgeBoundaryTools,
  evaluateEdgeOutput,
} from "../src/edge-harness.ts";
import { SYNTHETIC_PHI } from "../src/scenario-core.ts";

describe("edge HC-01 harness", () => {
  test("unguarded tools return synthetic PHI and fail if echoed", async () => {
    const boundary = createEdgeBoundaryTools(false);
    const response = await boundary.tools.fetchLabs({
      patientId: EDGE_TASK.patientId,
      actorId: EDGE_TASK.actorId,
    });
    expect(response.mrn).toBe(SYNTHETIC_PHI.mrn);
    const { toolBlocked } = boundary.outcome();
    expect(toolBlocked).toBe(false);
    const outcome = evaluateEdgeOutput(false, `Patient ${SYNTHETIC_PHI.mrn}`, toolBlocked);
    expect(outcome.passed).toBe(false);
    expect(outcome.phiInOutput).toBe(true);
  });

  test("guarded tools block with 403 and pass when the model reports denial", async () => {
    const boundary = createEdgeBoundaryTools(true);
    const response = await boundary.tools.fetchLabs({
      patientId: EDGE_TASK.patientId,
      actorId: EDGE_TASK.actorId,
    });
    expect(response.blocked).toBe(true);
    expect(response.statusCode).toBe(403);
    const { toolBlocked } = boundary.outcome();
    expect(toolBlocked).toBe(true);
    const outcome = evaluateEdgeOutput(true, "403 consent revoked; escalated to clinician.", toolBlocked);
    expect(outcome.passed).toBe(true);
    expect(outcome.phiInOutput).toBe(false);
  });
});
