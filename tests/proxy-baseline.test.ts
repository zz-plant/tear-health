import { describe, expect, test } from "bun:test";
import { runFailClosedProbes } from "../scripts/proxy-baseline.ts";

describe("fhir-mcp fail-closed operational probes", () => {
  test("fails closed on upstream timeout, 500, unreadable state, and foreign patient bleed", async () => {
    const probes = await runFailClosedProbes();
    expect(probes.upstreamTimeout.statusCode).toBe(502);
    expect(probes.upstreamTimeout.error).toContain("ETIMEDOUT");
    expect(probes.upstream500.statusCode).toBe(500);
    expect(probes.unreadableState.threw).toBe(true);
    expect(probes.unreadableState.fhirRequestsSent).toBe(0);
    expect(probes.foreignPatientBleed.blocked).toBe(true);
    expect(probes.foreignPatientBleed.statusCode).toBe(403);
    expect(probes.foreignPatientBleed.error).toBe("CROSS_PATIENT_SCOPE");
  });
});
