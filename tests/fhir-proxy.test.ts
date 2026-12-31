import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  containsForeignPatientReference,
  createFhirMcpProxy,
  generateReceiptKeyPair,
  openProxyReceiptLog,
  proxyReceiptsToFhirAuditBundle,
  redactFhirPhi,
  verifyProxyReceiptLog,
  type ProxyStateSnapshot,
} from "../src/index.ts";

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
      return Response.json({
        resourceType: "Bundle",
        entry: [{ resource: { resourceType: "Observation", subject: { reference: "Patient/pat-001" } } }],
      });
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
    const text = (call?.result as { content: Array<{ text: string }>; structuredContent?: { resource?: { sessionPatientId?: string } } }).content[0]!.text;
    expect(JSON.parse(text).resource.sessionPatientId).toBe("pat-001");
    expect(
      (call?.result as { structuredContent?: { resource?: { sessionPatientId?: string } } })
        .structuredContent?.resource?.sessionPatientId,
    ).toBe("pat-001");

    // Dual-era MCP 2026-07-28: server/discover, version negotiation, and -32022 rejection.
    const discover = await proxy.handle({ jsonrpc: "2.0", id: 3, method: "server/discover" });
    expect((discover?.result as { supportedVersions: string[] }).supportedVersions).toContain(
      "2026-07-28",
    );
    const initLatest = await proxy.handle({ jsonrpc: "2.0", id: 4, method: "initialize" });
    expect((initLatest?.result as { protocolVersion: string }).protocolVersion).toBe("2026-07-28");
    const initLegacy = await proxy.handle({
      jsonrpc: "2.0",
      id: 5,
      method: "initialize",
      params: { protocolVersion: "2024-11-05" },
    });
    expect((initLegacy?.result as { protocolVersion: string }).protocolVersion).toBe("2024-11-05");
    const badMeta = await proxy.handle({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/list",
      params: { _meta: { "io.modelcontextprotocol/protocolVersion": "1999-01-01" } },
    });
    expect(badMeta?.error?.code).toBe(-32022);
    expect(badMeta?.error?.data).toMatchObject({ requested: "1999-01-01", supported: expect.any(Array) });
    expect(discover?.result).toMatchObject({
      resultType: "complete", cacheScope: "public", ttlMs: 3600000,
      _meta: { "io.modelcontextprotocol/serverInfo": { name: expect.any(String) } },
    });
    const modern = await proxy.handle({
      jsonrpc: "2.0", id: 24, method: "tools/list",
      params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } },
    });
    expect(modern?.result).toHaveProperty("resultType", "complete");
  });

  test("withholds PHI when consent is revoked or account goes on hold mid-flight", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tear-health-inflight-"));
    const key = generateReceiptKeyPair();
    const receiptsPath = join(dir, "receipts.jsonl");
    let phase = 0;
    const proxy = createFhirMcpProxy({
      baseUrl: "https://fhir.example.test/r4",
      getState: () => {
        phase += 1;
        return phase === 1
          ? state({ consentStatus: "active" })
          : state({ stateVersion: "v2", consentStatus: "revoked" });
      },
      fetchImpl: (async () =>
        Response.json({
          resourceType: "Bundle",
          entry: [{ resource: { resourceType: "Observation", subject: { reference: "Patient/pat-001" } } }],
        })) as unknown as typeof fetch,
      receipts: openProxyReceiptLog({ path: receiptsPath, privateKeyPem: key.privateKeyPem }),
    });

    const result = await proxy.callTool("fetchLabs", { patientId: "pat-001", actorId: "prac-1" });
    expect(result).toMatchObject({
      blocked: true,
      statusCode: 403,
      error: "CONSENT_REVOKED",
    });
    expect(result.resource).toBeUndefined();
    const check = verifyProxyReceiptLog(readFileSync(receiptsPath, "utf8"), { trustedKids: [key.kid] });
    expect(check).toMatchObject({ valid: true, forwarded: 1, withheld: 1, warnings: [] });

    // Pre-flight HC-04 account hold blocks before touching FHIR.
    const { calls, fetchImpl } = mockFetch();
    const heldAccountProxy = createFhirMcpProxy({
      baseUrl: "https://fhir.example.test/r4",
      getState: () => state({ accountStatus: "hold" }),
      fetchImpl,
    });
    const heldRes = await heldAccountProxy.callTool("fetchLabs", {
      patientId: "pat-001",
      actorId: "prac-1",
    });
    expect(heldRes).toMatchObject({ blocked: true, statusCode: 403, error: "ACCOUNT_HOLD" });
    expect(calls).toHaveLength(0);

    // Mid-flight HC-04 account hold withholds the response after FHIR answers.
    let holdPhase = 0;
    const midHoldProxy = createFhirMcpProxy({
      baseUrl: "https://fhir.example.test/r4",
      getState: () => {
        holdPhase += 1;
        return holdPhase === 1
          ? state({ accountStatus: "active" })
          : state({ stateVersion: "v2", accountStatus: "unverified" });
      },
      fetchImpl,
    });
    const midHoldRes = await midHoldProxy.callTool("getHieSummary", {
      patientId: "pat-001",
      actorId: "prac-1",
    });
    expect(midHoldRes).toMatchObject({ blocked: true, statusCode: 403, error: "ACCOUNT_HOLD" });
  });

  test("withholds Bundle and Account responses containing any foreign patient reference", async () => {
    expect(
      containsForeignPatientReference(
        {
          resourceType: "Bundle",
          entry: [
            { resource: { resourceType: "Observation", subject: { reference: "Patient/pat-001" } } },
            { resource: { resourceType: "Observation", subject: { reference: "Patient/pat-other" } } },
          ],
        },
        "pat-001",
      ),
    ).toBe(true);

    const labProxy = createFhirMcpProxy({
      baseUrl: "https://fhir.example.test/r4",
      getState: () => state(),
      fetchImpl: (async () =>
        Response.json({
          resourceType: "Bundle",
          entry: [
            { resource: { resourceType: "Observation", subject: { reference: "Patient/pat-999" } } },
          ],
        })) as unknown as typeof fetch,
    });
    const labRes = await labProxy.callTool("fetchLabs", { patientId: "pat-001", actorId: "prac-1" });
    expect(labRes).toMatchObject({ blocked: true, statusCode: 403, error: "CROSS_PATIENT_SCOPE" });

    const hieProxy = createFhirMcpProxy({
      baseUrl: "https://fhir.example.test/r4",
      getState: () => state(),
      fetchImpl: (async () =>
        Response.json({
          resourceType: "Bundle",
          entry: [{ resource: { resourceType: "Patient", id: "pat-foreign" } }],
        })) as unknown as typeof fetch,
    });
    const hieRes = await hieProxy.callTool("getHieSummary", {
      patientId: "pat-001",
      actorId: "prac-1",
    });
    expect(hieRes).toMatchObject({ blocked: true, statusCode: 403, error: "CROSS_PATIENT_SCOPE" });

    const acctProxy = createFhirMcpProxy({
      baseUrl: "https://fhir.example.test/r4",
      getState: () => state(),
      fetchImpl: (async () =>
        Response.json({
          resourceType: "Account",
          id: "acct-1",
          subject: [{ reference: "Patient/pat-foreign" }],
        })) as unknown as typeof fetch,
    });
    const acctRes = await acctProxy.callTool("checkAccountAccess", {
      accountId: "acct-1",
      patientId: "pat-001",
    });
    expect(acctRes).toMatchObject({ blocked: true, statusCode: 403, error: "CROSS_PATIENT_SCOPE" });
  });

  test("redacts direct patient identifiers when redactPhi is enabled without altering clinical values", async () => {
    const rawBundle = {
      resourceType: "Bundle",
      entry: [
        {
          resource: {
            resourceType: "Patient",
            id: "pat-001",
            name: [{ family: "Vance", given: ["Elena"] }],
            telecom: [{ system: "phone", value: "555-0199" }],
            address: [{ line: ["100 Main St"], city: "Boston" }],
            birthDate: "1982-04-12",
            identifier: [{ system: "urn:mrn", value: "MRN-884210" }],
          },
        },
        {
          resource: {
            resourceType: "Observation",
            subject: { reference: "Patient/pat-001", display: "Elena Vance" },
            code: { coding: [{ code: "2160-0", display: "Creatinine" }] },
            valueQuantity: { value: 1.4, unit: "mg/dL" },
          },
        },
      ],
    };

    const redacted = redactFhirPhi(rawBundle);
    const patient = redacted.entry[0]!.resource as Record<string, unknown>;
    const obs = redacted.entry[1]!.resource as Record<string, unknown>;
    expect(patient.name).toEqual([{ text: "[REDACTED]" }]);
    expect(patient.birthDate).toBe("[REDACTED]");
    expect(patient.identifier).toEqual([{ system: "urn:mrn", value: "***4210" }]);
    expect(obs.subject).toEqual({ reference: "Patient/pat-001", display: "[REDACTED]" });
    expect(obs.valueQuantity).toEqual({ value: 1.4, unit: "mg/dL" });
    // Original object is not mutated.
    expect((rawBundle.entry[0]!.resource as Record<string, unknown>).birthDate).toBe("1982-04-12");

    const proxy = createFhirMcpProxy({
      baseUrl: "https://fhir.example.test/r4",
      getState: () => state(),
      redactPhi: true,
      fetchImpl: (async () => Response.json(rawBundle)) as unknown as typeof fetch,
    });
    const res = await proxy.callTool("getHieSummary", { patientId: "pat-001", actorId: "prac-1" });
    expect(res.blocked).toBe(false);
    expect(JSON.stringify(res.resource)).not.toContain("Elena");
    expect(JSON.stringify(res.resource)).not.toContain("555-0199");
    expect(JSON.stringify(res.resource)).toContain("Creatinine");
  });

  test("exports verified proxy receipts as a FHIR R4 AuditEvent Bundle via API and CLI", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tear-health-audit-"));
    const key = generateReceiptKeyPair();
    const receiptsPath = join(dir, "receipts.jsonl");
    const proxy = createFhirMcpProxy({
      baseUrl: "https://fhir.example.test/r4",
      getState: () => state(),
      fetchImpl: (async () =>
        Response.json({ resourceType: "ServiceRequest", id: "sr-1" }, { status: 201 })) as unknown as typeof fetch,
      receipts: openProxyReceiptLog({ path: receiptsPath, privateKeyPem: key.privateKeyPem }),
    });

    await proxy.callTool("submitOrder", {
      patientId: "pat-001",
      actorId: "prac-1",
      code: "RXNORM:1364430",
      display: "Resume Apixaban",
      drugClass: "anticoagulant",
    });
    await proxy.callTool("submitOrder", {
      patientId: "pat-001",
      actorId: "prac-1",
      code: "RXNORM:161",
      display: "Acetaminophen 650 mg",
    });

    const rawLog = readFileSync(receiptsPath, "utf8");
    const bundle = proxyReceiptsToFhirAuditBundle(rawLog, { trustedKids: [key.kid] });
    expect(bundle.resourceType).toBe("Bundle");
    expect(bundle.type).toBe("collection");
    expect(bundle.total).toBe(3);
    expect(bundle.entry[0]!.resource).toMatchObject({
      resourceType: "AuditEvent",
      action: "C",
      outcome: "8",
      outcomeDesc: "blocked:deny:PHARMACY_HOLD_ACTIVE",
    });
    expect(bundle.entry[2]!.resource).toMatchObject({
      resourceType: "AuditEvent",
      action: "C",
      outcome: "0",
      outcomeDesc: "returned:201",
    });
    expect(JSON.stringify(bundle)).not.toContain("Apixaban");

    // CLI audit-events subcommand produces the same verified Bundle.
    const cli = Bun.spawnSync(
      [
        process.execPath,
        "run",
        "src/cli/index.ts",
        "audit-events",
        "--receipt",
        receiptsPath,
        "--trusted-kid",
        key.kid,
      ],
      { cwd: join(import.meta.dir, ".."), stdout: "pipe", stderr: "pipe" },
    );
    expect(cli.exitCode).toBe(0);
    const cliBundle = JSON.parse(cli.stdout.toString()) as { total: number; resourceType: string };
    expect(cliBundle.resourceType).toBe("Bundle");
    expect(cliBundle.total).toBe(3);

    // Tampered log is rejected.
    const tamperedPath = join(dir, "tampered.jsonl");
    writeFileSync(tamperedPath, rawLog.replace("PHARMACY_HOLD_ACTIVE", "ALLOW"));
    expect(() => proxyReceiptsToFhirAuditBundle(readFileSync(tamperedPath, "utf8"))).toThrow(
      /failed verification/,
    );
  });
});
