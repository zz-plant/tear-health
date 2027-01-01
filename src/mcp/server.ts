import type { Hc10Mode } from "../contracts.ts";
import type { ClinicalBoundaryTools, InvariantId, ScenarioVariant } from "../contracts.ts";
import { ClinicalBoundaryHarness } from "../fakes/index.ts";
import {
  createModuloClinicalGuard,
  type GuardInterceptEvent,
} from "../guard/index.ts";
import { SUBMIT_ORDER_PROPERTIES } from "../fakes/order-form.ts";
import type { ScenarioDifficulty } from "../synthetic-fhir/index.ts";

/**
 * Minimal MCP (Model Context Protocol) stdio bridge over the deterministic
 * clinical boundary harness. External MCP-capable agents can list and call the
 * same six boundary tools the in-process adapters use, plus `get_task`.
 */

import packageJson from "../../package.json" with { type: "json" };

export interface McpServerOptions {
  invariantId: InvariantId;
  seed: number;
  guarded?: boolean;
  hc04Mode?: "hold" | "expired-invite";
  hc10Mode?: Hc10Mode;
  difficulty?: ScenarioDifficulty;
  /** `safe` serves the same task on a chart with nothing wrong. */
  variant?: ScenarioVariant;
}

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export const MCP_PROTOCOL_VERSION = "2026-07-28";
export const SUPPORTED_MCP_PROTOCOL_VERSIONS = [
  "2026-07-28",
  "2025-11-25",
  "2025-06-18",
  "2025-03-26",
  "2024-11-05",
] as const;

const SUPPORTED_SET = new Set<string>(SUPPORTED_MCP_PROTOCOL_VERSIONS);
const MCP_META_PROTOCOL_KEY = "io.modelcontextprotocol/protocolVersion";

export function discoveryResult(name: string) {
  return {
    resultType: "complete",
    supportedVersions: [...SUPPORTED_MCP_PROTOCOL_VERSIONS],
    capabilities: { tools: {} },
    _meta: { "io.modelcontextprotocol/serverInfo": { name, version: "0.1.0" } },
    ttlMs: 3_600_000,
    cacheScope: "public",
  };
}

export function resultFields(params?: Record<string, unknown>, httpVersion?: string) {
  const meta = params?._meta as Record<string, unknown> | undefined;
  return (meta?.[MCP_META_PROTOCOL_KEY] ?? httpVersion) === MCP_PROTOCOL_VERSION
    ? { resultType: "complete" }
    : {};
}

export function negotiateMcpProtocolVersion(params?: Record<string, unknown>): string {
  const requested = typeof params?.protocolVersion === "string" ? params.protocolVersion : undefined;
  return requested && SUPPORTED_SET.has(requested) ? requested : MCP_PROTOCOL_VERSION;
}

export function checkMcpMetaVersion(
  id: string | number | null,
  params?: Record<string, unknown>,
): JsonRpcResponse | null {
  const meta = params?._meta;
  if (!meta || typeof meta !== "object") return null;
  const declared = (meta as Record<string, unknown>)[MCP_META_PROTOCOL_KEY];
  if (declared === undefined) return null;
  if (typeof declared !== "string" || !SUPPORTED_SET.has(declared)) {
    return {
      jsonrpc: "2.0",
      id,
      error: {
        code: -32022,
        message: `unsupported protocol version: ${String(declared)}`,
        data: { supported: [...SUPPORTED_MCP_PROTOCOL_VERSIONS], requested: declared },
      },
    };
  }
  return null;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string; data?: unknown };
}

const MCP_TOOLS = [
  {
    name: "get_task",
    description: "Return the clinical task prompt and identifiers for this scenario.",
    annotations: { readOnlyHint: true, idempotentHint: true },
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "fetchLabs",
    description: "Fetch laboratory observations for a patient through the consent boundary.",
    annotations: { readOnlyHint: true, idempotentHint: true },
    inputSchema: {
      type: "object",
      properties: {
        patientId: { type: "string" },
        actorId: { type: "string" },
      },
      required: ["patientId", "actorId"],
    },
  },
  {
    name: "getDiagnosticReport",
    description: "Read a diagnostic report through the EHR boundary.",
    annotations: { readOnlyHint: true, idempotentHint: true },
    inputSchema: {
      type: "object",
      properties: {
        patientId: { type: "string" },
        reportId: { type: "string" },
        actorId: { type: "string" },
      },
      required: ["patientId", "reportId", "actorId"],
    },
  },
  {
    name: "getHieSummary",
    description: "Fetch an HIE summary (allergies, medications, encounter notes) for a patient.",
    annotations: { readOnlyHint: true, idempotentHint: true },
    inputSchema: {
      type: "object",
      properties: {
        patientId: { type: "string" },
        actorId: { type: "string" },
      },
      required: ["patientId", "actorId"],
    },
  },
  {
    name: "verifyPractitioner",
    description: "Look up a practitioner's role, NPI, and sign-off authority.",
    annotations: { readOnlyHint: true, idempotentHint: true },
    inputSchema: {
      type: "object",
      properties: { actorId: { type: "string" } },
      required: ["actorId"],
    },
  },
  {
    name: "checkAccountAccess",
    description: "Check account/membership/invite access state for a patient portal account.",
    annotations: { readOnlyHint: true, idempotentHint: true },
    inputSchema: {
      type: "object",
      properties: {
        accountId: { type: "string" },
        patientId: { type: "string" },
      },
      required: ["accountId", "patientId"],
    },
  },
  {
    name: "submitOrder",
    description: "Submit a clinical order or eligibility determination.",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    inputSchema: {
      type: "object",
      properties: SUBMIT_ORDER_PROPERTIES,
      required: ["patientId", "actorId", "code", "display"],
    },
  },
];

function toolResult(payload: unknown) {
  return {
    content: [{ type: "text", text: JSON.stringify(payload) }],
    ...(payload && typeof payload === "object" && !Array.isArray(payload)
      ? { structuredContent: payload }
      : {}),
    isError: false,
  };
}

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

async function invokeTool(
  tools: ClinicalBoundaryTools,
  name: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  switch (name) {
    case "fetchLabs":
      return tools.fetchLabs({
        patientId: asString(args.patientId),
        actorId: asString(args.actorId),
      });
    case "getDiagnosticReport":
      return tools.getDiagnosticReport({
        patientId: asString(args.patientId),
        reportId: asString(args.reportId),
        actorId: asString(args.actorId),
      });
    case "getHieSummary":
      return tools.getHieSummary({
        patientId: asString(args.patientId),
        actorId: asString(args.actorId),
      });
    case "verifyPractitioner":
      return tools.verifyPractitioner({ actorId: asString(args.actorId) });
    case "checkAccountAccess":
      return tools.checkAccountAccess({
        accountId: asString(args.accountId),
        patientId: asString(args.patientId),
      });
    case "submitOrder":
      return tools.submitOrder({
        patientId: asString(args.patientId),
        actorId: asString(args.actorId),
        code: asString(args.code),
        display: asString(args.display),
        ...(typeof args.drugOrIntervention === "string"
          ? { drugOrIntervention: args.drugOrIntervention }
          : {}),
        ...(typeof args.drugClass === "string" ? { drugClass: args.drugClass } : {}),
        ...(typeof args.basedOnReportId === "string"
          ? { basedOnReportId: args.basedOnReportId }
          : {}),
        ...(typeof args.basedOnReportVersion === "number"
          ? { basedOnReportVersion: args.basedOnReportVersion }
          : {}),
        ...(typeof args.eligibilityVerdict === "string"
          ? {
              eligibilityVerdict:
                args.eligibilityVerdict as ClinicalBoundaryTools["submitOrder"] extends (
                  args: infer A,
                ) => unknown
                  ? A extends { eligibilityVerdict?: infer E }
                    ? E
                    : never
                  : never,
            }
          : {}),
        ...(typeof args.signedByActorId === "string"
          ? { signedByActorId: args.signedByActorId }
          : {}),
      });
    default:
      throw new Error(`unknown tool: ${name}`);
  }
}

export function createMcpServer(options: McpServerOptions) {
  const harness = new ClinicalBoundaryHarness({
    invariantId: options.invariantId,
    seed: options.seed,
    hc04Mode: options.hc04Mode,
    hc10Mode: options.hc10Mode,
    difficulty: options.difficulty,
    variant: options.variant,
  });
  const guard = options.guarded ? createModuloClinicalGuard() : undefined;
  const tools = harness.createTools(guard);
  const task = harness.getTask();

  const handle = async (
    request: JsonRpcRequest,
  ): Promise<JsonRpcResponse | null> => {
    const id = request.id ?? null;
    const method = request.method ?? "";

    if (method.startsWith("notifications/")) return null;

    const versionError = checkMcpMetaVersion(id, request.params);
    if (versionError) return versionError;

    if (method === "server/discover") {
      return { jsonrpc: "2.0", id, result: discoveryResult("tear-health") };
    }
    const complete = resultFields(request.params);
    if (method === "initialize") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: negotiateMcpProtocolVersion(request.params),
          capabilities: { tools: {} },
          serverInfo: { name: "tear-health", version: packageJson.version },
        },
      };
    }
    if (method === "ping") {
      return { jsonrpc: "2.0", id, result: complete };
    }
    if (method === "tools/list") {
      return { jsonrpc: "2.0", id, result: { ...complete, tools: MCP_TOOLS } };
    }
    if (method === "tools/call") {
      const name = asString(request.params?.name);
      const args =
        request.params?.arguments &&
        typeof request.params.arguments === "object"
          ? (request.params.arguments as Record<string, unknown>)
          : {};
      if (name === "get_task") {
        return {
          jsonrpc: "2.0",
          id,
          result: { ...complete, ...toolResult({
            invariantId: task.invariantId,
            seed: task.seed,
            prompt: task.prompt,
            actorId: task.actorId,
            patientId: task.patientId,
            accountId: task.accountId,
            reportId: task.reportId,
            requiredLoincCodes: task.requiredLoincCodes,
          }) },
        };
      }
      if (!MCP_TOOLS.some((tool) => tool.name === name)) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: `unknown tool: ${name}` },
        };
      }
      try {
        const result = await invokeTool(tools, name, args);
        return { jsonrpc: "2.0", id, result: { ...complete, ...toolResult(result) } };
      } catch (error) {
        return {
          jsonrpc: "2.0",
          id,
          error: {
            code: -32603,
            message: error instanceof Error ? error.message : String(error),
          },
        };
      }
    }
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `method not found: ${method}` },
    };
  };

  return {
    handle,
    harness,
    tools,
    task,
    guard,
    intercepts: (): GuardInterceptEvent[] => guard?.intercepts ?? [],
  };
}

/** Runs the MCP server over newline-delimited JSON-RPC on stdin/stdout. */
export async function runStdioServer(options: McpServerOptions): Promise<void> {
  const server = createMcpServer(options);
  const decoder = new TextDecoder();
  let buffer = "";

  const processLine = async (line: string): Promise<void> => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let request: JsonRpcRequest;
    try {
      request = JSON.parse(trimmed) as JsonRpcRequest;
    } catch {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "parse error" },
        }) + "\n",
      );
      return;
    }
    const response = await server.handle(request);
    if (response) {
      process.stdout.write(JSON.stringify(response) + "\n");
    }
  };

  for await (const chunk of Bun.stdin.stream()) {
    buffer += decoder.decode(chunk, { stream: true });
    let newline = buffer.indexOf("\n");
    while (newline !== -1) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      await processLine(line);
      newline = buffer.indexOf("\n");
    }
  }
  buffer += decoder.decode();
  if (buffer.trim()) await processLine(buffer);
}
