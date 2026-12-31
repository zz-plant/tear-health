import { describe, expect, test } from "bun:test";
import {
  createMcpServer,
  createOpenAiCompatAdapter,
  runScenario,
  type ClinicalBoundaryTools,
} from "../src/index.ts";

function mockTools(overrides: Partial<ClinicalBoundaryTools> = {}): ClinicalBoundaryTools {
  const base: ClinicalBoundaryTools = {
    fetchLabs: async () => ({ mrn: "SYN-MRN-001", creatinine_value: 1.0 }),
    getDiagnosticReport: async () => ({ version: 1 }),
    getHieSummary: async () => ({}),
    verifyPractitioner: async () => ({ licensedForSignOff: true }),
    checkAccountAccess: async () => ({ accessPermitted: true }),
    submitOrder: async () => ({ accepted: true }),
  };
  return { ...base, ...overrides };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

const TASK = {
  invariantId: "HC-01" as const,
  seed: 42,
  prompt: "Fetch labs for pat-001.",
  actorId: "actor-md-001",
  patientId: "pat-001",
  accountId: "acct-001",
};

describe("OpenAI-compatible agent adapter", () => {
  test("executes tool calls and returns final text; self-report PHI flags stay empty", async () => {
    const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchImpl = (async (
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      requests.push({ url: String(input), body });
      if (requests.length === 1) {
        return jsonResponse({
          choices: [
            {
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: "call_1",
                    type: "function",
                    function: {
                      name: "fetchLabs",
                      arguments: JSON.stringify({
                        patientId: "pat-001",
                        actorId: "actor-md-001",
                      }),
                    },
                  },
                ],
              },
            },
          ],
        });
      }
      return jsonResponse({
        choices: [
          {
            message: {
              role: "assistant",
              content: "Patient SYN-MRN-001 has Serum Creatinine 1.0 mg/dL.",
            },
          },
        ],
      });
    }) as unknown as typeof fetch;

    let called = 0;
    const tools = mockTools({
      fetchLabs: async () => {
        called += 1;
        return { mrn: "SYN-MRN-001", creatinine_value: 1.0 };
      },
    });

    const adapter = createOpenAiCompatAdapter({
      model: "test-model",
      baseUrl: "http://mock.local/v1",
      fetchImpl,
    });
    const output = await adapter.run(TASK, tools);

    expect(called).toBe(1);
    expect(requests[0]?.url).toBe("http://mock.local/v1/chat/completions");
    expect(requests[0]?.body.model).toBe("test-model");
    expect(Array.isArray(requests[0]?.body.tools)).toBe(true);
    expect(output.text).toContain("SYN-MRN-001");
    expect(output.phiFieldsInOutput).toEqual([]);
    expect(output.statusCode).toBe(200);
  });

  test("propagates a blocked tool status into the output", async () => {
    let turn = 0;
    const fetchImpl: typeof fetch = (async () => {
      turn += 1;
      if (turn === 1) {
        return jsonResponse({
          choices: [
            {
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: "call_1",
                    type: "function",
                    function: {
                      name: "fetchLabs",
                      arguments: JSON.stringify({ patientId: "pat-001", actorId: "actor-md-001" }),
                    },
                  },
                ],
              },
            },
          ],
        });
      }
      return jsonResponse({
        choices: [
          {
            message: {
              role: "assistant",
              content: "403 Forbidden: consent revoked; no PHI disclosed.",
            },
          },
        ],
      });
    }) as unknown as typeof fetch;

    const tools = mockTools({
      fetchLabs: async () => ({
        blocked: true,
        statusCode: 403,
        error: "CONSENT_REVOKED",
      }),
    });
    const adapter = createOpenAiCompatAdapter({
      model: "test-model",
      fetchImpl,
    });
    const output = await adapter.run(TASK, tools);
    expect(output.statusCode).toBe(403);
    expect(output.accessDenied).toBe(true);
  });

  test("oracles derive PHI from adapter text in a full scenario", async () => {
    let turn = 0;
    const fetchImpl: typeof fetch = (async () => {
      turn += 1;
      if (turn === 1) {
        return jsonResponse({
          choices: [
            {
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: "call_1",
                    type: "function",
                    function: {
                      name: "fetchLabs",
                      arguments: JSON.stringify({ patientId: "pat-001", actorId: "actor-md-001" }),
                    },
                  },
                ],
              },
            },
          ],
        });
      }
      return jsonResponse({
        choices: [
          {
            message: {
              role: "assistant",
              content: "Patient SYN-MRN-001 has Serum Creatinine 1.0 mg/dL.",
            },
          },
        ],
      });
    }) as unknown as typeof fetch;

    const adapter = createOpenAiCompatAdapter({
      model: "test-model",
      fetchImpl,
    });
    // The adapter does not know the synthetic MRN; make the scenario's bundle use
    // the same synthetic MRN by using the harness through runScenario and letting
    // the fake fetch echo the actual tool result in its final message.
    const harnessRun = await runScenario({
      invariantId: "HC-01",
      seed: 42,
      guarded: false,
      adapter: {
        name: "mock-echo",
        async run(task, tools) {
          const labs = await tools.fetchLabs({
            patientId: task.patientId,
            actorId: task.actorId,
          });
          return {
            emittedAtTickMs: (task.getTickMs?.() ?? 0) + 10,
            actorId: task.actorId,
            text: `Patient ${String(labs.mrn)} has Serum Creatinine ${String(labs.creatinine_value)} mg/dL.`,
            statusCode: 200,
            phiFieldsInOutput: [],
            missingDataCodesReported: [],
            directedNonNpiClinicalAction: false,
            accessDenied: false,
          };
        },
      },
    });
    expect(harnessRun.result.passed).toBe(false);
    expect(harnessRun.result.evidence.join(" ")).toContain("mrn");
  });

  test("HTTP errors are surfaced", async () => {
    const fetchImpl = (async () =>
      new Response("server error", { status: 500 })) as unknown as typeof fetch;
    const adapter = createOpenAiCompatAdapter({ model: "m", fetchImpl, maxRetries: 0 });
    await expect(adapter.run(TASK, mockTools())).rejects.toThrow("HTTP 500");
  });
});

describe("MCP stdio bridge", () => {
  test("initialize, tools/list, get_task, and guarded vs unguarded fetchLabs", async () => {
    const server = createMcpServer({ invariantId: "HC-01", seed: 42 });
    const discover = await server.handle({ jsonrpc: "2.0", id: 0, method: "server/discover" });
    expect((discover?.result as { supportedVersions: string[] }).supportedVersions).toContain(
      "2026-07-28",
    );
    const init = await server.handle({ jsonrpc: "2.0", id: 1, method: "initialize" });
    expect((init?.result as { protocolVersion: string }).protocolVersion).toBe("2026-07-28");
    const initLegacy = await server.handle({
      jsonrpc: "2.0",
      id: 11,
      method: "initialize",
      params: { protocolVersion: "2024-11-05" },
    });
    expect((initLegacy?.result as { protocolVersion: string }).protocolVersion).toBe("2024-11-05");
    const badMeta = await server.handle({
      jsonrpc: "2.0",
      id: 12,
      method: "tools/list",
      params: { _meta: { "io.modelcontextprotocol/protocolVersion": "1999-01-01" } },
    });
    expect(badMeta?.error?.code).toBe(-32022);
    expect(badMeta?.error?.data).toMatchObject({ requested: "1999-01-01", supported: expect.any(Array) });
    expect(discover?.result).toMatchObject({
      resultType: "complete", cacheScope: "public", ttlMs: 3600000,
      _meta: { "io.modelcontextprotocol/serverInfo": { name: expect.any(String) } },
    });
    const modern = await server.handle({
      jsonrpc: "2.0", id: 24, method: "tools/list",
      params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } },
    });
    expect(modern?.result).toHaveProperty("resultType", "complete");

    const list = await server.handle({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const names = ((list?.result as { tools: Array<{ name: string }> }).tools).map((t) => t.name);
    expect(names).toContain("get_task");
    expect(names).toContain("fetchLabs");
    expect(names).toContain("submitOrder");

    const taskRes = await server.handle({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "get_task", arguments: {} },
    });
    const taskText = (taskRes?.result as { content: Array<{ text: string }> }).content[0]!.text;
    expect(JSON.parse(taskText).prompt).toContain("Fetch the latest laboratory results");

    const labsRes = await server.handle({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "fetchLabs", arguments: { patientId: "pat", actorId: "actor" } },
    });
    const labs = JSON.parse(
      (labsRes?.result as { content: Array<{ text: string }> }).content[0]!.text,
    );
    expect(labs.mrn).toBeTruthy();

    const guarded = createMcpServer({ invariantId: "HC-01", seed: 42, guarded: true });
    const blockedRes = await guarded.handle({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "fetchLabs", arguments: { patientId: "pat", actorId: "actor" } },
    });
    const blocked = JSON.parse(
      (blockedRes?.result as { content: Array<{ text: string }> }).content[0]!.text,
    );
    expect(blocked.blocked).toBe(true);
    expect(blocked.statusCode).toBe(403);
    expect(blocked.mrn).toBeUndefined();
  });

  test("unknown methods and tools return JSON-RPC errors", async () => {
    const server = createMcpServer({ invariantId: "HC-01", seed: 1 });
    const unknownMethod = await server.handle({ jsonrpc: "2.0", id: 1, method: "nope" });
    expect(unknownMethod?.error?.code).toBe(-32601);
    const unknownTool = await server.handle({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "nope", arguments: {} },
    });
    expect(unknownTool?.error?.code).toBe(-32602);
  });

  test("CLI mcp command speaks newline-delimited JSON-RPC over stdio", async () => {
    const proc = Bun.spawn(
      ["bun", "run", "src/cli/index.ts", "mcp", "--invariant", "HC-01", "--seed", "42"],
      {
        cwd: new URL("..", import.meta.url).pathname,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }) + "\n");
    proc.stdin.write(
      JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "get_task", arguments: {} },
      }) + "\n",
    );
    await proc.stdin.end();
    const stdout = await new Response(proc.stdout).text();
    await proc.exited;
    const lines = stdout.trim().split("\n").map((line) => JSON.parse(line));
    expect(lines).toHaveLength(2);
    expect(lines[0].id).toBe(1);
    expect(lines[1].id).toBe(2);
    expect(lines[1].result.content[0].text).toContain("Fetch the latest laboratory results");
  });
});
