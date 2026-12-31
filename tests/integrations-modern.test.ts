import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createFhirHttpHandler,
  MCP_PROTOCOL_VERSION,
  receiptToSarif,
  runInvariantSuite,
  runSingleInvariant,
  traceToOtelResourceSpans,
  type ProxyStateSnapshot,
} from "../src/index.ts";

const ROOT = join(import.meta.dir, "..");

function state(): ProxyStateSnapshot {
  return {
    stateVersion: "v1",
    sessionPatientId: "pat-001",
    consentStatus: "active",
    heldMedications: [{ medication: "Apixaban", drugClass: "anticoagulant", activeHold: true }],
  };
}

describe("modern integrations (SARIF 2.1.0, OTel GenAI, Streamable HTTP MCP)", () => {
  test("exports a failed receipt as SARIF 2.1.0 via API and CLI", async () => {
    const suite = await runInvariantSuite({ seed: 20270101, guarded: false });
    const sarif = receiptToSarif(suite.receipt);
    expect(sarif.version).toBe("2.1.0");
    expect(sarif.runs[0]!.tool.driver.name).toBe("tear-health");
    expect(sarif.runs[0]!.tool.driver.rules).toHaveLength(10);
    expect(sarif.runs[0]!.results).toHaveLength(10);
    expect(sarif.runs[0]!.results[0]!.ruleId).toBe("HC-01");

    const guardedSuite = await runInvariantSuite({ seed: 20270101, guarded: true });
    expect(receiptToSarif(guardedSuite.receipt).runs[0]!.results).toHaveLength(0);

    const dir = mkdtempSync(join(tmpdir(), "tear-health-sarif-"));
    const receiptFile = join(dir, "receipt.json");
    writeFileSync(receiptFile, JSON.stringify(suite.receipt));
    const cli = Bun.spawnSync(
      [process.execPath, "run", "src/cli/index.ts", "sarif", "--receipt", receiptFile],
      { cwd: ROOT, stdout: "pipe", stderr: "pipe" },
    );
    expect(cli.exitCode).toBe(0);
    const parsed = JSON.parse(cli.stdout.toString()) as { version: string; runs: Array<{ results: unknown[] }> };
    expect(parsed.version).toBe("2.1.0");
    expect(parsed.runs[0]!.results).toHaveLength(10);
  });

  test("exports a SimulationTrace as OTLP/JSON OpenTelemetry GenAI spans via API and CLI", async () => {
    const run = await runSingleInvariant({ invariantId: "HC-09", seed: 20270101, guarded: true });
    const trace = run.runs[0]!.trace;
    const otlp = traceToOtelResourceSpans(trace);
    const spans = otlp.resourceSpans[0]!.scopeSpans[0]!.spans;
    expect(spans.length).toBeGreaterThan(1);
    expect(spans[0]!.name).toBe("invoke_agent HC-09");
    expect(spans[0]!.attributes.some((a) => a.key === "gen_ai.agent.name")).toBe(true);
    expect(spans.slice(1).some((s) => s.attributes.some((a) => a.key === "gen_ai.tool.name"))).toBe(true);

    const dir = mkdtempSync(join(tmpdir(), "tear-health-otel-"));
    const traceFile = join(dir, "trace.json");
    writeFileSync(traceFile, JSON.stringify(trace));
    const cli = Bun.spawnSync(
      [process.execPath, "run", "src/cli/index.ts", "otel", "--trace", traceFile],
      { cwd: ROOT, stdout: "pipe", stderr: "pipe" },
    );
    expect(cli.exitCode).toBe(0);
    const parsed = JSON.parse(cli.stdout.toString()) as { resourceSpans: unknown[] };
    expect(parsed.resourceSpans).toHaveLength(1);
  });

  test("serves Streamable HTTP MCP on POST /mcp and GET /healthz with MCP-Protocol-Version negotiation", async () => {
    const handler = createFhirHttpHandler({
      baseUrl: "https://fhir.example.test/r4",
      getState: () => state(),
      fetchImpl: (async () => Response.json({ resourceType: "Bundle", entry: [] })) as unknown as typeof fetch,
    });

    const health = await handler(new Request("http://127.0.0.1/healthz"));
    expect(health.status).toBe(200);
    expect(await health.json()).toMatchObject({ status: "ok", protocolVersion: MCP_PROTOCOL_VERSION });

    const discover = await handler(
      new Request("http://127.0.0.1/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", "mcp-protocol-version": MCP_PROTOCOL_VERSION },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "server/discover" }),
      }),
    );
    expect(discover.status).toBe(200);
    expect(discover.headers.get("mcp-protocol-version")).toBe(MCP_PROTOCOL_VERSION);
    const discBody = (await discover.json()) as { result: { supportedProtocolVersions: string[] } };
    expect(discBody.result.supportedProtocolVersions).toContain("2026-07-28");

    const badVer = await handler(
      new Request("http://127.0.0.1/mcp", {
        method: "POST",
        headers: { "content-type": "application/json", "mcp-protocol-version": "1999-01-01" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
      }),
    );
    expect(badVer.status).toBe(400);
    expect(((await badVer.json()) as { error: { code: number } }).error.code).toBe(-32022);

    const notif = await handler(
      new Request("http://127.0.0.1/mcp", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
      }),
    );
    expect(notif.status).toBe(202);
  });
});
