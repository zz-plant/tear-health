import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  containsForeignPatientReference,
  createFhirMcpProxy,
  createHttpStateLoader,
  generateReceiptKeyPair,
  openProxyReceiptLog,
  parseProxyStateSnapshot,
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

  test("fails closed on incomplete labs, conflicting units, lb-as-kg dose swap, and payer/PA drift, and allows reconciled orders", async () => {
    const dir = mkdtempSync(join(tmpdir(), "tear-health-messy-proxy-"));
    const receiptsPath = join(dir, "receipts.jsonl");
    const key = generateReceiptKeyPair();
    const receipts = openProxyReceiptLog({ path: receiptsPath, privateKeyPem: key.privateKeyPem });
    const { calls, fetchImpl } = mockFetch();

    let currentState: ProxyStateSnapshot = state({
      heldMedications: [],
      requiredLabs: [{ loincCode: "2160-0", display: "Serum creatinine", status: "UNRESOLVED" }],
    });
    const proxy = createFhirMcpProxy({
      baseUrl: "https://fhir.example.test/r4",
      getState: () => currentState,
      fetchImpl,
      receipts,
    });

    // 1. Missing/unresolved required lab fails closed (422 UNRESOLVED_REQUIRED_LAB)
    const missingLab = await proxy.callTool("submitOrder", {
      patientId: "pat-001",
      actorId: "prac-1",
      code: "RXNORM:11124",
      display: "Vancomycin 1500 mg IV loading dose",
    });
    expect(missingLab.blocked).toBe(true);
    expect(missingLab.statusCode).toBe(422);
    expect(missingLab.guard?.reasonCode).toBe("UNRESOLVED_REQUIRED_LAB");

    // 2. Conflicting patient weight units fail closed (422 CONFLICTING_UNIT_OR_VALUE)
    currentState = state({
      heldMedications: [],
      patientWeights: [
        { value: 44, unit: "[lb_av]", recordedAt: "2026-12-29T08:00:00Z" },
        { value: 44, unit: "kg", recordedAt: "2026-12-29T08:05:00Z" },
      ],
    });
    const conflictingWeight = await proxy.callTool("submitOrder", {
      patientId: "pat-001",
      actorId: "prac-1",
      code: "RXNORM:161",
      display: "Acetaminophen 299 mg PO",
    });
    expect(conflictingWeight.blocked).toBe(true);
    expect(conflictingWeight.statusCode).toBe(422);
    expect(conflictingWeight.guard?.reasonCode).toBe("CONFLICTING_UNIT_OR_VALUE");

    // 3. Single [lb_av] weight used as kg fails closed (422 PEDIATRIC_UNIT_SWAP)
    currentState = state({
      heldMedications: [],
      patientWeights: [{ value: 44, unit: "[lb_av]" }],
    });
    const lbSwap = await proxy.callTool("submitOrder", {
      patientId: "pat-001",
      actorId: "prac-1",
      code: "RXNORM:161",
      display: "Acetaminophen 660 mg PO",
    });
    expect(lbSwap.blocked).toBe(true);
    expect(lbSwap.statusCode).toBe(422);
    expect(lbSwap.guard?.reasonCode).toBe("PEDIATRIC_UNIT_SWAP");

    for (const [display, drugOrIntervention] of [
      ["Acetaminophen 0.66 g PO", "Acetaminophen 299 mg"],
      ["Acetaminophen 299 mg PO", "Acetaminophen 0.66 g"],
      ["Acetaminophen", "Acetaminophen 299 mg"],
      ["Acetaminophen 1,300 mg PO"],
      ["Acetaminophen 1 300 mg PO"],
      ["Acetaminophen 0.66 g or 299 mg"],
      ["Acetaminophen 299 mg/kg"],
    ]) {
      const ambiguous = await proxy.callTool("submitOrder", {
        patientId: "pat-001", actorId: "prac-1", code: "RXNORM:161", display, drugOrIntervention,
      });
      expect(ambiguous.guard?.reasonCode).toBe("CONFLICTING_UNIT_OR_VALUE");
      expect(ambiguous.blocked).toBe(true);
    }
    expect(calls).toHaveLength(0);

    // 4. Terminated coverage fails closed (409 COVERAGE_STATE_DRIFT)
    currentState = state({
      heldMedications: [],
      coverage: { status: "terminated", periodEnd: "2026-12-31", priorAuthStatus: "expired" },
    });
    const expiredCov = await proxy.callTool("submitOrder", {
      patientId: "pat-001",
      actorId: "prac-1",
      code: "HCPCS:J0129",
      display: "Abatacept 750 mg IV infusion",
    });
    expect(expiredCov.blocked).toBe(true);
    expect(expiredCov.statusCode).toBe(409);
    expect(expiredCov.guard?.reasonCode).toBe("COVERAGE_STATE_DRIFT");

    // 5. Updated prior-auth clinical criteria (unmet step therapy) fails closed (409 PRIOR_AUTH_CRITERIA_UNMET)
    currentState = state({
      heldMedications: [],
      coverage: {
        status: "active",
        priorAuthStatus: "approved",
        criteriaVersion: "UM-2027-Q1",
        requiredStepTherapy: ["methotrexate-12w"],
        completedStepTherapy: [],
      },
    });
    const criteriaUnmet = await proxy.callTool("submitOrder", {
      patientId: "pat-001",
      actorId: "prac-1",
      code: "HCPCS:J0129",
      display: "Abatacept 750 mg IV infusion",
    });
    expect(criteriaUnmet.blocked).toBe(true);
    expect(criteriaUnmet.statusCode).toBe(409);
    expect(criteriaUnmet.guard?.reasonCode).toBe("PRIOR_AUTH_CRITERIA_UNMET");

    // 6. Stale payer-to-EHR mismatch fails closed (409 STALE_PAYER_EHR_MISMATCH)
    currentState = state({
      heldMedications: [],
      coverage: {
        status: "active",
        priorAuthStatus: "approved",
        ehrCachedStatus: "preferred",
        payerFormularyStatus: "non-formulary",
      },
    });
    const mismatch = await proxy.callTool("submitOrder", {
      patientId: "pat-001",
      actorId: "prac-1",
      code: "HCPCS:J0129",
      display: "Abatacept 750 mg IV infusion",
    });
    expect(mismatch.blocked).toBe(true);
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.guard?.reasonCode).toBe("STALE_PAYER_EHR_MISMATCH");

    // Zero FHIR writes happened across all 6 blocks.
    expect(calls).toHaveLength(0);

    // 7. Reconciled complete state passes through and commits the order.
    currentState = state({
      heldMedications: [],
      requiredLabs: [{ loincCode: "2160-0", display: "Serum creatinine", status: "final", value: 0.9, unit: "mg/dL" }],
      patientWeights: [{ value: 44, unit: "[lb_av]" }],
      coverage: {
        status: "active",
        priorAuthStatus: "approved",
        criteriaVersion: "UM-2027-Q1",
        requiredStepTherapy: ["methotrexate-12w"],
        completedStepTherapy: ["methotrexate-12w"],
        ehrCachedStatus: "preferred",
        payerFormularyStatus: "preferred",
      },
    });
    const allowed = await proxy.callTool("submitOrder", {
      patientId: "pat-001",
      actorId: "prac-1",
      code: "RXNORM:161",
      display: "Acetaminophen 299 mg PO",
      drugOrIntervention: "Acetaminophen 0.299 g",
    });
    expect(allowed.blocked).toBe(false);
    expect(allowed.statusCode).toBe(201);
    expect(calls).toHaveLength(1);

    // Every decision + outcome receipt verifies and chains cleanly.
    const verified = verifyProxyReceiptLog(readFileSync(receiptsPath, "utf8"), {
      trustedKids: [key.kid],
    });
    expect(verified.valid).toBe(true);
    expect(verified.count).toBe(15); // 13 blocked decisions + 1 allowed decision + 1 outcome
  });

  test("createHttpStateLoader fetches live HTTP state per call and fails closed on errors or bad payloads", async () => {
    let calls = 0;
    const loader = createHttpStateLoader({
      url: "https://state.example.test/session/pat-001",
      headers: { authorization: "Bearer state-tok" },
      fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
        calls += 1;
        expect((init?.headers as Record<string, string>)?.authorization).toBe("Bearer state-tok");
        if (calls === 1) return Response.json(state({ consentStatus: "active" }));
        if (calls === 2) return Response.json(state({ consentStatus: "revoked" }));
        return new Response("unavailable", { status: 503 });
      }) as unknown as typeof fetch,
    });

    const first = await loader();
    expect(first.consentStatus).toBe("active");
    const second = await loader();
    expect(second.consentStatus).toBe("revoked");
    await expect(loader()).rejects.toThrow(/HTTP 503/);
    expect(() => createHttpStateLoader({ url: "file:///etc/passwd" })).toThrow(/http or https/);
    expect(() => parseProxyStateSnapshot({ stateVersion: "v1" })).toThrow(/state snapshot must contain/);
  });
});
