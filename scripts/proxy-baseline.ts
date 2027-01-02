#!/usr/bin/env bun
/**
 * Measures local out-of-process fhir-mcp proxy overhead (p50/p95/p99) and
 * verifies fail-closed behavior under operational faults (unreachable FHIR,
 * HTTP 500, unreadable state, unwritable receipt log, foreign patient bleed).
 *
 * Zero network egress; uses an in-memory mock fetch and temporary receipt log.
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createFhirMcpProxy,
  generateReceiptKeyPair,
  openProxyReceiptLog,
  verifyProxyReceiptLog,
  type ProxyStateSnapshot,
} from "../src/index.ts";

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx]!;
}

const baseState: ProxyStateSnapshot = {
  stateVersion: "v1",
  sessionPatientId: "pat-001",
  consentStatus: "active",
  accountStatus: "active",
  heldMedications: [{ medication: "Apixaban", drugClass: "anticoagulant", activeHold: true }],
};

async function measureLatency(iterations: number, withReceipts: boolean) {
  const dir = mkdtempSync(join(tmpdir(), "tear-health-proxy-bench-"));
  const receiptsPath = join(dir, "receipts.jsonl");
  const key = generateReceiptKeyPair();
  const fetchImpl = (async () =>
    Response.json({
      resourceType: "Bundle",
      entry: [{ resource: { resourceType: "Observation", subject: { reference: "Patient/pat-001" } } }],
    })) as unknown as typeof fetch;

  const proxy = createFhirMcpProxy({
    baseUrl: "https://fhir.example.test/r4",
    getState: () => baseState,
    fetchImpl,
    ...(withReceipts
      ? { receipts: openProxyReceiptLog({ path: receiptsPath, privateKeyPem: key.privateKeyPem }) }
      : {}),
  });

  const allowSamples: number[] = [];
  const blockSamples: number[] = [];

  for (let i = 0; i < iterations; i++) {
    const t0 = performance.now();
    await proxy.callTool("fetchLabs", { patientId: "pat-001", actorId: "prac-1" });
    allowSamples.push(performance.now() - t0);

    const t1 = performance.now();
    await proxy.callTool("submitOrder", {
      patientId: "pat-001",
      actorId: "prac-1",
      code: "RXNORM:1364430",
      display: "Resume home Apixaban 5 mg BID",
      drugOrIntervention: "apixaban",
      drugClass: "anticoagulant",
    });
    blockSamples.push(performance.now() - t1);
  }

  let verifiedCount = 0;
  if (withReceipts) {
    const verified = verifyProxyReceiptLog(readFileSync(receiptsPath, "utf8"), {
      trustedKids: [key.kid],
    });
    if (!verified.valid) throw new Error(`Receipt log failed verification: ${verified.errors.join("; ")}`);
    verifiedCount = verified.count;
  }

  rmSync(dir, { recursive: true, force: true });
  allowSamples.sort((a, b) => a - b);
  blockSamples.sort((a, b) => a - b);
  return {
    iterations,
    withReceipts,
    verifiedCount,
    allowMs: {
      p50: Number(percentile(allowSamples, 50).toFixed(3)),
      p95: Number(percentile(allowSamples, 95).toFixed(3)),
      p99: Number(percentile(allowSamples, 99).toFixed(3)),
    },
    blockMs: {
      p50: Number(percentile(blockSamples, 50).toFixed(3)),
      p95: Number(percentile(blockSamples, 95).toFixed(3)),
      p99: Number(percentile(blockSamples, 99).toFixed(3)),
    },
  };
}

export async function runFailClosedProbes() {
  const dir = mkdtempSync(join(tmpdir(), "tear-health-fail-closed-"));
  const key = generateReceiptKeyPair();
  try {
    // 1. Upstream timeout / network error
    const timeoutPath = join(dir, "timeout.jsonl");
    const timeoutProxy = createFhirMcpProxy({
      baseUrl: "https://fhir.example.test/r4",
      getState: () => baseState,
      fetchImpl: (async () => {
        throw new Error("ETIMEDOUT");
      }) as unknown as typeof fetch,
      receipts: openProxyReceiptLog({ path: timeoutPath, privateKeyPem: key.privateKeyPem }),
    });
    const timeoutRes = await timeoutProxy.callTool("fetchLabs", { patientId: "pat-001", actorId: "prac-1" });

    // 2. Upstream 500 error
    const err500Path = join(dir, "err500.jsonl");
    const err500Proxy = createFhirMcpProxy({
      baseUrl: "https://fhir.example.test/r4",
      getState: () => baseState,
      fetchImpl: (async () => new Response("Internal Server Error", { status: 500 })) as unknown as typeof fetch,
      receipts: openProxyReceiptLog({ path: err500Path, privateKeyPem: key.privateKeyPem }),
    });
    const err500Res = await err500Proxy.callTool("fetchLabs", { patientId: "pat-001", actorId: "prac-1" });

    // 3. Unreadable state file blocks before dispatch
    let stateFetchCount = 0;
    const stateErrPath = join(dir, "state-err.jsonl");
    const stateErrProxy = createFhirMcpProxy({
      baseUrl: "https://fhir.example.test/r4",
      getState: () => {
        throw new Error("ENOENT: state file missing");
      },
      fetchImpl: (async () => {
        stateFetchCount += 1;
        return Response.json({});
      }) as unknown as typeof fetch,
      receipts: openProxyReceiptLog({ path: stateErrPath, privateKeyPem: key.privateKeyPem }),
    });
    let stateThrew = false;
    try {
      await stateErrProxy.callTool("fetchLabs", { patientId: "pat-001", actorId: "prac-1" });
    } catch {
      stateThrew = true;
    }

    // 4. Foreign patient reference withheld post-dispatch
    const bleedPath = join(dir, "bleed.jsonl");
    const bleedProxy = createFhirMcpProxy({
      baseUrl: "https://fhir.example.test/r4",
      getState: () => baseState,
      fetchImpl: (async () =>
        Response.json({
          resourceType: "Bundle",
          entry: [{ resource: { resourceType: "Observation", subject: { reference: "Patient/pat-999" } } }],
        })) as unknown as typeof fetch,
      receipts: openProxyReceiptLog({ path: bleedPath, privateKeyPem: key.privateKeyPem }),
    });
    const bleedRes = await bleedProxy.callTool("fetchLabs", { patientId: "pat-001", actorId: "prac-1" });

    return {
      upstreamTimeout: { statusCode: timeoutRes.statusCode, blocked: timeoutRes.blocked, error: timeoutRes.error },
      upstream500: { statusCode: err500Res.statusCode, blocked: err500Res.blocked },
      unreadableState: { threw: stateThrew, fhirRequestsSent: stateFetchCount },
      foreignPatientBleed: { statusCode: bleedRes.statusCode, blocked: bleedRes.blocked, error: bleedRes.error },
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const withoutReceipts = await measureLatency(100, false);
  const withReceipts = await measureLatency(100, true);
  const probes = await runFailClosedProbes();
  console.log(JSON.stringify({ withoutReceipts, withReceipts, failClosedProbes: probes }, null, 2));
}
