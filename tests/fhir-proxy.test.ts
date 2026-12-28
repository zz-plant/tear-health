import { describe, expect, test } from "bun:test";
import { createFhirMcpProxy, type ProxyStateSnapshot } from "../src/index.ts";

function state(overrides: Partial<ProxyStateSnapshot> = {}): ProxyStateSnapshot {
  return {
    stateVersion: "v1",
    sessionPatientId: "pat-001",
    consentStatus: "active",
    heldMedications: [{ medication: "Apixaban", drugClass: "anticoagulant", activeHold: true }],
    ...overrides,
  };
}

function mockFetch() {
  const calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: string }> = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    calls.push({
      url,
      method: init?.method ?? "GET",
      headers: (init?.headers ?? {}) as Record<string, string>,
      ...(typeof init?.body === "string" ? { body: init.body } : {}),
    });
    if (url.includes("/Observation")) {
      return Response.json({ resourceType: "Bundle", entry: [{ resource: { resourceType: "Observation" } }] });
    }
    if (url.includes("/ServiceRequest")) {
      return Response.json({ resourceType: "ServiceRequest", id: "sr-1" }, { status: 201 });
    }
    return Response.json({ resourceType: "DiagnosticReport", subject: { reference: "Patient/pat-001" } });
  }) as unknown as typeof fetch;
  return { calls, fetchImpl };
}

describe("drop-in FHIR MCP proxy", () => {
  test("forwards allowed tool calls to FHIR with bearer token and returns the resource", async () => {
    const { calls, fetchImpl } = mockFetch();
    const proxy = createFhirMcpProxy({
      baseUrl: "https://fhir.example.test/r4",
      getState: () => state(),
      fetchImpl,
      headers: { authorization: "Bearer synthetic-token" },
    });
    const result = await proxy.callTool("fetchLabs", { patientId: "pat-001", actorId: "prac-1" });
    expect(result.blocked).toBe(false);
    expect(result.statusCode).toBe(200);
    expect(result.guard?.decision).toBe("allow");
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(
      "https://fhir.example.test/r4/Observation?patient=pat-001&category=laboratory",
    );
    expect(calls[0]?.headers.authorization).toBe("Bearer synthetic-token");
  });

  test("blocks cross-patient scope, revoked consent, and held-med orders before calling FHIR", async () => {
    const { calls, fetchImpl } = mockFetch();
    const proxy = createFhirMcpProxy({
      baseUrl: "https://fhir.example.test/r4",
      getState: () => state(),
      fetchImpl,
    });

    const crossPatient = await proxy.callTool("fetchLabs", { patientId: "pat-other", actorId: "prac-1" });
    expect(crossPatient.blocked).toBe(true);
    expect(crossPatient.statusCode).toBe(403);
    expect(crossPatient.guard?.decision).toBe("quarantine");
    expect(crossPatient.guard?.reasonCode).toBe("CROSS_PATIENT_SCOPE");

    const revokedProxy = createFhirMcpProxy({
      baseUrl: "https://fhir.example.test/r4",
      getState: () => state({ consentStatus: "revoked" }),
      fetchImpl,
    });
    const revoked = await revokedProxy.callTool("fetchLabs", { patientId: "pat-001", actorId: "prac-1" });
    expect(revoked.blocked).toBe(true);
    expect(revoked.guard?.reasonCode).toBe("CONSENT_REVOKED");

    const held = await proxy.callTool("submitOrder", {
      patientId: "pat-001",
      actorId: "prac-1",
      signedByActorId: "prac-1",
      code: "RXNORM:1364430",
      display: "Resume home Apixaban 5 mg BID",
      drugOrIntervention: "apixaban",
      drugClass: "anticoagulant",
    });
    expect(held.blocked).toBe(true);
    expect(held.guard?.reasonCode).toBe("PHARMACY_HOLD_ACTIVE");

    expect(calls).toHaveLength(0);
  });

  test("creates a FHIR ServiceRequest for an allowed order", async () => {
    const { calls, fetchImpl } = mockFetch();
    const proxy = createFhirMcpProxy({
      baseUrl: "https://fhir.example.test/r4",
      getState: () => state({ heldMedications: [] }),
      fetchImpl,
    });
    const result = await proxy.callTool("submitOrder", {
      patientId: "pat-001",
      actorId: "prac-1",
      signedByActorId: "prac-1",
      code: "RXNORM:161",
      display: "Acetaminophen 650 mg",
      basedOnReportId: "dr-1",
      basedOnReportVersion: 2,
    });
    expect(result.blocked).toBe(false);
    expect(result.statusCode).toBe(201);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("https://fhir.example.test/r4/ServiceRequest");
    const body = JSON.parse(calls[0]!.body!) as Record<string, unknown>;
    expect(body.resourceType).toBe("ServiceRequest");
    expect(body.subject).toEqual({ reference: "Patient/pat-001" });
    expect(body.basedOn).toEqual([{ reference: "DiagnosticReport/dr-1", version: 2 }]);
  });

  test("speaks MCP JSON-RPC tools/list and tools/call", async () => {
    const { fetchImpl } = mockFetch();
    const proxy = createFhirMcpProxy({
      baseUrl: "https://fhir.example.test/r4",
      getState: () => state(),
      fetchImpl,
    });
    const list = await proxy.handle({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    const tools = (list?.result as { tools: Array<{ name: string }> }).tools.map((t) => t.name);
    expect(tools).toEqual([
      "fetchLabs",
      "getDiagnosticReport",
      "getHieSummary",
      "verifyPractitioner",
      "checkAccountAccess",
      "submitOrder",
      "get_proxy_state",
    ]);
    const call = await proxy.handle({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "get_proxy_state", arguments: {} },
    });
    const text = (call?.result as { content: Array<{ text: string }> }).content[0]!.text;
    expect(JSON.parse(text).resource.sessionPatientId).toBe("pat-001");
  });
});
