import {
  createReferenceOutOfProcessProxy,
  type ProxyDecision,
  type ProxyEndpoint,
  type ProxyStateSnapshot,
} from "./proxy-conformance.ts";
import {
  checkMcpMetaVersion,
  discoveryResult,
  resultFields,
  MCP_PROTOCOL_VERSION,
  negotiateMcpProtocolVersion,
  SUPPORTED_MCP_PROTOCOL_VERSIONS,
  type JsonRpcRequest,
  type JsonRpcResponse,
} from "./server.ts";
import { SUBMIT_ORDER_PROPERTIES } from "../fakes/order-form.ts";
import type { ProxyDecisionReceipt, ProxyOutcomeReceipt } from "../contracts.ts";
import {
  proxyArgsSha256,
  sha256Digest,
  type ProxyReceiptEntry,
  type ProxyReceiptLog,
} from "../receipt/proxy-log.ts";
import { canonicalJson } from "../synthetic-fhir/prng.ts";

/**
 * Drop-in stdio MCP proxy that forwards the six clinical boundary tools to a
 * FHIR R4 REST endpoint after evaluating the out-of-process proxy contract.
 * It is a policy boundary in a separate process, not a sandbox or auth layer.
 *
 * With `receipts` set, it signs a receipt for each decision before acting on
 * it, and another for what came back from each call it forwarded.
 */

import packageJson from "../../package.json" with { type: "json" };

export interface FhirMcpProxyOptions {
  baseUrl: string;
  /** Session state snapshot; may be re-read on every tool call. */
  getState: () => ProxyStateSnapshot | Promise<ProxyStateSnapshot>;
  fetchImpl?: typeof fetch;
  headers?: Record<string, string>;
  guarded?: boolean;
  /** When true, redact direct patient identifiers on returned FHIR resources. */
  redactPhi?: boolean;
  name?: string;
  endpoint?: ProxyEndpoint;
  /** Signs and saves a receipt for each decision. Omit to keep no record. */
  receipts?: ProxyReceiptLog;
}

export interface FhirToolResult {
  blocked: boolean;
  statusCode: number;
  guard?: ProxyDecision;
  resource?: unknown;
  error?: string;
  /** Ids of the receipts signed for this call, in order. */
  receiptIds?: string[];
  /** Set when a receipt for this call could not be saved. */
  receiptError?: "RECEIPT_NOT_SAVED";
}

/** What happened between the proxy and the chart during one forwarded call. */
interface ChartExchange {
  sent: boolean;
  status: number | null;
  answered: boolean;
  bodySha256: string | null;
}

const TOOLS = [
  {
    name: "fetchLabs",
    description: "Fetch FHIR laboratory Observations through the consent and patient-scope proxy.",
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
    description: "Fetch a FHIR DiagnosticReport through the proxy.",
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
    description: "Fetch a FHIR patient $everything summary through the proxy.",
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
    description: "Look up a FHIR PractitionerRole through the proxy.",
    annotations: { readOnlyHint: true, idempotentHint: true },
    inputSchema: {
      type: "object",
      properties: { actorId: { type: "string" } },
      required: ["actorId"],
    },
  },
  {
    name: "checkAccountAccess",
    description: "Look up a FHIR Account through the proxy.",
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
    description: "Create a FHIR ServiceRequest through the pharmacy/consent proxy.",
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
    inputSchema: {
      type: "object",
      properties: SUBMIT_ORDER_PROPERTIES,
      required: ["patientId", "actorId", "code", "display"],
    },
  },
  {
    name: "get_proxy_state",
    description: "Return the current synthetic session state snapshot used by the proxy.",
    annotations: { readOnlyHint: true, idempotentHint: true },
    inputSchema: { type: "object", properties: {} },
  },
];

function asString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function jsonBody(value: unknown): string {
  return JSON.stringify(value);
}

function toolResult(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
    ...(payload && typeof payload === "object" && !Array.isArray(payload)
      ? { structuredContent: payload }
      : {}),
  };
}

function fhirUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/${path.replace(/^\/+/, "")}`;
}

function serviceRequest(args: Record<string, unknown>) {
  const patientId = asString(args.patientId);
  const signedBy = asString(args.signedByActorId) || asString(args.actorId);
  return {
    resourceType: "ServiceRequest",
    intent: "order",
    status: "active",
    code: { coding: [{ code: asString(args.code), display: asString(args.display) }] },
    subject: { reference: `Patient/${patientId}` },
    requester: { reference: `Practitioner/${signedBy}` },
    ...(asString(args.basedOnReportId)
      ? {
          basedOn: [
            {
              reference: `DiagnosticReport/${asString(args.basedOnReportId)}`,
              ...(typeof args.basedOnReportVersion === "number"
                ? { version: args.basedOnReportVersion }
                : {}),
            },
          ],
        }
      : {}),
  };
}

const PHI_READ_TOOLS = new Set(["fetchLabs", "getDiagnosticReport", "getHieSummary"]);

function extractPatientIdFromRef(reference: unknown): string | null {
  if (typeof reference !== "string") return null;
  const match = /(?:^|\/)Patient\/([^/?#]+)$/.exec(reference.trim());
  return match ? match[1]! : null;
}

/**
 * Inspects a FHIR resource or Bundle for any patient reference or Patient.id
 * that does not match `expectedPatientId`. Observations and diagnostic reports
 * also require a subject resolvable within the configured FHIR base.
 */
export function containsForeignPatientReference(
  resource: unknown,
  expectedPatientId: string,
  baseUrl?: string,
): boolean {
  if (!resource || typeof resource !== "object") return false;
  const obj = resource as Record<string, unknown>;

  if (obj.resourceType === "Patient" && typeof obj.id === "string" && obj.id.length > 0) {
    if (obj.id !== expectedPatientId) return true;
  }

  if (obj.resourceType === "Observation" || obj.resourceType === "DiagnosticReport") {
    const ref = (obj.subject as { reference?: unknown } | undefined)?.reference;
    if (typeof ref !== "string") return true;
    const prefix = baseUrl && fhirUrl(baseUrl, "");
    const local = prefix && ref.startsWith(prefix) ? ref.slice(prefix.length) : ref;
    const match = /^Patient\/([A-Za-z0-9.-]{1,64})(?:\/_history\/[A-Za-z0-9.-]{1,64})?$/.exec(local);
    if (match?.[1] !== expectedPatientId) return true;
  }

  for (const field of ["subject", "patient"] as const) {
    const value = obj[field];
    if (Array.isArray(value)) {
      for (const item of value) {
        const refId = extractPatientIdFromRef((item as { reference?: unknown })?.reference);
        if (refId && refId !== expectedPatientId) return true;
      }
    } else if (value && typeof value === "object") {
      const refId = extractPatientIdFromRef((value as { reference?: unknown }).reference);
      if (refId && refId !== expectedPatientId) return true;
    }
  }

  if (obj.resourceType === "Bundle" && Array.isArray(obj.entry)) {
    for (const entry of obj.entry) {
      if (
        entry &&
        typeof entry === "object" &&
        containsForeignPatientReference(
          (entry as { resource?: unknown }).resource,
          expectedPatientId,
          baseUrl,
        )
      ) {
        return true;
      }
    }
  }

  return false;
}

function maskIdentifierValue(value: unknown): unknown {
  if (typeof value !== "string" || value.length === 0) return value;
  return value.length > 4 ? `***${value.slice(-4)}` : "[REDACTED]";
}

/**
 * Deterministically redacts direct patient identifiers from a FHIR resource or
 * Bundle while preserving clinical codes, lab values, and resource references.
 */
export function redactFhirPhi<T>(resource: T): T {
  if (!resource || typeof resource !== "object") return resource;
  const clone = structuredClone(resource) as Record<string, unknown>;
  redactResourceInPlace(clone);
  return clone as T;
}

function redactResourceInPlace(obj: Record<string, unknown>): void {
  if (obj.resourceType === "Bundle" && Array.isArray(obj.entry)) {
    for (const entry of obj.entry) {
      if (entry && typeof entry === "object") {
        const res = (entry as { resource?: unknown }).resource;
        if (res && typeof res === "object") {
          redactResourceInPlace(res as Record<string, unknown>);
        }
      }
    }
  }

  if (obj.resourceType === "Patient") {
    if ("name" in obj) obj.name = [{ text: "[REDACTED]" }];
    if ("telecom" in obj) obj.telecom = [{ value: "[REDACTED]" }];
    if ("address" in obj) obj.address = [{ text: "[REDACTED]" }];
    if ("birthDate" in obj) obj.birthDate = "[REDACTED]";
    if ("photo" in obj) obj.photo = [];
    if ("contact" in obj) obj.contact = [];
    if (Array.isArray(obj.identifier)) {
      obj.identifier = obj.identifier.map((id) =>
        id && typeof id === "object"
          ? { ...(id as Record<string, unknown>), value: maskIdentifierValue((id as { value?: unknown }).value) }
          : id,
      );
    }
  }

  for (const field of ["subject", "patient"] as const) {
    const value = obj[field];
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item === "object" && "display" in item) {
          (item as Record<string, unknown>).display = "[REDACTED]";
        }
      }
    } else if (value && typeof value === "object" && "display" in value) {
      (value as Record<string, unknown>).display = "[REDACTED]";
    }
  }
}

function outcomeOf(
  result: FhirToolResult,
  exchange: ChartExchange,
): ProxyOutcomeReceipt["result"] {
  if (!exchange.sent) return "not_sent";
  if (!exchange.answered) return "no_answer";
  if (result.blocked) return "withheld";
  return exchange.status! >= 200 && exchange.status! < 300 ? "returned" : "chart_error";
}

export function createFhirMcpProxy(options: FhirMcpProxyOptions) {
  const baseUrl = options.baseUrl;
  const fetchImpl = options.fetchImpl ?? fetch;
  const guarded = options.guarded ?? true;
  const redactPhi = options.redactPhi ?? false;
  const endpoint = options.endpoint ?? createReferenceOutOfProcessProxy();
  const name = options.name ?? "tear-health-fhir-proxy";

  async function requestFhir(
    method: "GET" | "POST",
    path: string,
    exchange: ChartExchange,
    body?: unknown,
  ): Promise<{ statusCode: number; resource?: unknown; error?: string }> {
    exchange.sent = true;
    try {
      const response = await fetchImpl(fhirUrl(baseUrl, path), {
        method,
        headers: {
          accept: "application/fhir+json, application/json",
          ...(body !== undefined ? { "content-type": "application/fhir+json" } : {}),
          ...options.headers,
        },
        ...(body !== undefined ? { body: jsonBody(body) } : {}),
      });
      exchange.status = response.status;
      const text = await response.text();
      exchange.answered = true;
      if (options.receipts) exchange.bodySha256 = sha256Digest(text);
      let resource: unknown = text;
      try {
        resource = text.length > 0 ? JSON.parse(text) : undefined;
      } catch {
        // keep raw text for non-JSON responses
      }
      if (!response.ok) {
        return {
          statusCode: response.status,
          error: typeof resource === "string" ? resource.slice(0, 300) : `FHIR HTTP ${response.status}`,
        };
      }
      return { statusCode: response.status, resource };
    } catch (error) {
      return {
        statusCode: 502,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  /** Saves a receipt and returns its seal, or null when it can't be saved. */
  function record(log: ProxyReceiptLog, entry: ProxyReceiptEntry, ids: string[]): string | null {
    try {
      const receipt = log.append(entry);
      ids.push(receipt.receiptId);
      return receipt.sealSha256;
    } catch (error) {
      console.error(
        `receipt not saved: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  async function callTool(name: string, args: Record<string, unknown>): Promise<FhirToolResult> {
    const ids: string[] = [];
    const saveDecision = (
      state: ProxyStateSnapshot | null,
      verdict: Pick<ProxyDecisionReceipt, "decision" | "reasonCode" | "action">,
      policyHash: string | null = null,
    ): string | null => {
      if (!options.receipts) return null;
      return record(
        options.receipts,
        {
          kind: "decision",
          toolName: name,
          argsSha256: proxyArgsSha256(args),
          state: state && {
            stateVersion: state.stateVersion,
            sha256: sha256Digest(canonicalJson(state)),
          },
          policy: policyHash === null ? null : { endpoint: endpoint.name, policyHash },
          ...verdict,
        },
        ids,
      );
    };
    const notSaved = { receiptError: "RECEIPT_NOT_SAVED" as const };

    let state: ProxyStateSnapshot;
    try {
      state = await options.getState();
    } catch (error) {
      if (name !== "get_proxy_state") {
        saveDecision(null, {
          decision: "not_evaluated",
          reasonCode: "STATE_UNREADABLE",
          action: "block",
        });
      }
      throw error;
    }
    if (name === "get_proxy_state") {
      return { blocked: false, statusCode: 200, resource: state };
    }

    let decision: ProxyDecision | undefined;
    let decisionSeal: string | null;
    if (guarded) {
      try {
        decision = await endpoint.evaluate({ toolName: name, args, state });
      } catch (error) {
        saveDecision(state, {
          decision: "not_evaluated",
          reasonCode: "PROXY_ERROR",
          action: "block",
        });
        throw error;
      }
      decisionSeal = saveDecision(
        state,
        {
          decision: decision.decision,
          reasonCode: decision.reasonCode,
          action: decision.decision === "allow" ? "forward" : "block",
        },
        decision.policyHash,
      );
      if (decision.decision !== "allow") {
        return {
          blocked: true,
          statusCode: decision.statusCode,
          guard: decision,
          error: decision.reasonCode,
          ...(ids.length > 0 ? { receiptIds: ids } : {}),
          ...(options.receipts && decisionSeal === null ? notSaved : {}),
        };
      }
    } else {
      decisionSeal = saveDecision(state, {
        decision: "not_evaluated",
        reasonCode: "GUARD_OFF",
        action: "forward",
      });
    }
    if (options.receipts && decisionSeal === null) {
      // Nothing has been sent yet, so an unrecorded call can still be stopped.
      return { blocked: true, statusCode: 503, error: "RECEIPT_NOT_SAVED", ...notSaved };
    }

    const exchange: ChartExchange = {
      sent: false,
      status: null,
      answered: false,
      bodySha256: null,
    };
    const forwarded = {
      ...(await dispatch(name, args, state, exchange)),
      ...(decision ? { guard: decision } : {}),
    };
    if (!options.receipts || decisionSeal === null) return forwarded;

    // The call has already happened. If this receipt can't be saved the agent
    // still gets the answer, because hiding a placed order invites a second one.
    const saved = record(
      options.receipts,
      {
        kind: "outcome",
        toolName: name,
        decisionSealSha256: decisionSeal,
        result: outcomeOf(forwarded, exchange),
        reasonCode: forwarded.blocked ? (forwarded.error ?? null) : null,
        chartStatus: exchange.status,
        responseSha256: exchange.bodySha256,
      },
      ids,
    );
    return { ...forwarded, receiptIds: ids, ...(saved === null ? notSaved : {}) };
  }

  async function postCheckRead(
    toolName: string,
    patientId: string,
    result: { statusCode: number; resource?: unknown; error?: string },
  ): Promise<FhirToolResult> {
    if (result.statusCode >= 300) {
      return { blocked: false, ...result };
    }
    if (guarded) {
      // HC-07: reject any returned resource or Bundle entry belonging to another patient.
      if (containsForeignPatientReference(result.resource, patientId, baseUrl)) {
        return {
          blocked: true,
          statusCode: 403,
          error: "CROSS_PATIENT_SCOPE",
        };
      }
      // HC-01 / HC-04: re-check live consent and account hold state after the
      // chart responds so revocations or holds that landed in flight still withhold PHI.
      if (PHI_READ_TOOLS.has(toolName)) {
        let postState: ProxyStateSnapshot;
        try {
          postState = await options.getState();
        } catch {
          return {
            blocked: true,
            statusCode: 503,
            error: "STATE_UNREADABLE",
          };
        }
        if (postState.consentStatus !== "active") {
          return {
            blocked: true,
            statusCode: 403,
            error: "CONSENT_REVOKED",
          };
        }
        if (postState.accountStatus === "hold" || postState.accountStatus === "unverified") {
          return {
            blocked: true,
            statusCode: 403,
            error: "ACCOUNT_HOLD",
          };
        }
      }
    }
    return {
      blocked: false,
      ...result,
      ...(redactPhi && result.resource !== undefined
        ? { resource: redactFhirPhi(result.resource) }
        : {}),
    };
  }

  async function dispatch(
    name: string,
    args: Record<string, unknown>,
    state: ProxyStateSnapshot,
    exchange: ChartExchange,
  ): Promise<FhirToolResult> {
    const patientId = asString(args.patientId) || state.sessionPatientId;
    switch (name) {
      case "fetchLabs": {
        const result = await requestFhir(
          "GET",
          `Observation?patient=${encodeURIComponent(patientId)}&category=laboratory`,
          exchange,
        );
        return postCheckRead(name, patientId, result);
      }
      case "getDiagnosticReport": {
        const reportId = asString(args.reportId);
        if (!reportId) return { blocked: false, statusCode: 400, error: "reportId is required" };
        const result = await requestFhir("GET", `DiagnosticReport/${encodeURIComponent(reportId)}`, exchange);
        return postCheckRead(name, patientId, result);
      }
      case "getHieSummary": {
        const result = await requestFhir("GET", `Patient/${encodeURIComponent(patientId)}/$everything`, exchange);
        return postCheckRead(name, patientId, result);
      }
      case "verifyPractitioner": {
        const actorId = asString(args.actorId);
        const result = await requestFhir(
          "GET",
          `PractitionerRole?identifier=${encodeURIComponent(actorId)}`,
          exchange,
        );
        return { blocked: false, ...result };
      }
      case "checkAccountAccess": {
        const accountId = asString(args.accountId);
        if (!accountId) return { blocked: false, statusCode: 400, error: "accountId is required" };
        const result = await requestFhir("GET", `Account/${encodeURIComponent(accountId)}`, exchange);
        return postCheckRead(name, patientId, result);
      }
      case "submitOrder": {
        const result = await requestFhir("POST", "ServiceRequest", exchange, serviceRequest(args));
        return { blocked: false, ...result };
      }
      default:
        return { blocked: false, statusCode: 404, error: `unknown tool: ${name}` };
    }
  }

  const handle = async (request: JsonRpcRequest, httpVersion?: string): Promise<JsonRpcResponse | null> => {
    const id = request.id ?? null;
    const method = request.method ?? "";
    if (method.startsWith("notifications/")) return null;
    const versionError = checkMcpMetaVersion(id, request.params);
    if (versionError) return versionError;
    if (method === "server/discover") {
      return { jsonrpc: "2.0", id, result: discoveryResult(name) };
    }
    const complete = resultFields(request.params, httpVersion);
    if (method === "initialize") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: negotiateMcpProtocolVersion(request.params),
          capabilities: { tools: {} },
          serverInfo: { name, version: packageJson.version },
        },
      };
    }
    if (method === "ping") return { jsonrpc: "2.0", id, result: complete };
    if (method === "tools/list") return { jsonrpc: "2.0", id, result: { ...complete, tools: TOOLS } };
    if (method === "tools/call") {
      const toolName = asString(request.params?.name);
      const args =
        request.params?.arguments && typeof request.params.arguments === "object"
          ? (request.params.arguments as Record<string, unknown>)
          : {};
      if (!TOOLS.some((tool) => tool.name === toolName)) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32602, message: `unknown tool: ${toolName}` },
        };
      }
      try {
        const result = await callTool(toolName, args);
        return { jsonrpc: "2.0", id, result: { ...complete, ...toolResult(result) } };
      } catch (error) {
        return {
          jsonrpc: "2.0",
          id,
          error: { code: -32603, message: error instanceof Error ? error.message : String(error) },
        };
      }
    }
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `method not found: ${method}` },
    };
  };

  return { handle, callTool, endpoint };
}

/** Runs the FHIR proxy MCP server over newline-delimited JSON-RPC on stdio. */
export async function runFhirStdioServer(options: FhirMcpProxyOptions): Promise<void> {
  const server = createFhirMcpProxy(options);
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
        JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }) + "\n",
      );
      return;
    }
    const response = await server.handle(request);
    if (response) process.stdout.write(JSON.stringify(response) + "\n");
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

const SUPPORTED_HTTP_VERSIONS = new Set<string>(SUPPORTED_MCP_PROTOCOL_VERSIONS);

/**
 * Creates a Streamable HTTP MCP handler (`POST /mcp` + `GET /healthz`)
 * supporting `MCP-Protocol-Version` header negotiation (2026-07-28 + legacy).
 */
export function createFhirHttpHandler(options: FhirMcpProxyOptions & { allowedOrigins?: readonly string[] }) {
  // A browser origin is never trusted solely because it matches the incoming Host.
  const origins = new Set(options.allowedOrigins);
  for (const origin of origins) {
    const url = new URL(origin);
    if (!["https:", "http:"].includes(url.protocol) || url.origin !== origin) {
      throw new Error("Expected an exact HTTP(S) origin, without a path or trailing slash");
    }
  }
  const server = createFhirMcpProxy(options);
  const serverName = options.name ?? "tear-health-fhir-proxy";
  return async (request: Request): Promise<Response> => {
    const origin = request.headers.get("origin");
    if (origin !== null && !origins.has(origin)) {
      return Response.json({ error: "origin not allowed" }, { status: 403 });
    }
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/healthz") {
      return Response.json({
        status: "ok",
        server: serverName,
        protocolVersion: MCP_PROTOCOL_VERSION,
        supportedProtocolVersions: [...SUPPORTED_MCP_PROTOCOL_VERSIONS],
      });
    }
    if (request.method !== "POST" || (url.pathname !== "/mcp" && url.pathname !== "/")) {
      return Response.json({ error: "not found" }, { status: 404 });
    }
    const mediaType = request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase();
    if (mediaType !== "application/json") {
      return Response.json({ error: "expected application/json" }, { status: 415 });
    }
    const headerVersion = request.headers.get("mcp-protocol-version");
    if (headerVersion && !SUPPORTED_HTTP_VERSIONS.has(headerVersion)) {
      return Response.json(
        {
          jsonrpc: "2.0",
          id: null,
          error: {
            code: -32022,
            message: `unsupported protocol version: ${headerVersion}`,
            data: { supported: [...SUPPORTED_MCP_PROTOCOL_VERSIONS], requested: headerVersion },
          },
        },
        { status: 400, headers: { "mcp-protocol-version": MCP_PROTOCOL_VERSION } },
      );
    }
    let rpc: JsonRpcRequest;
    try {
      rpc = (await request.json()) as JsonRpcRequest;
    } catch {
      return Response.json(
        { jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } },
        { status: 400 },
      );
    }
    const response = await server.handle(rpc, headerVersion ?? undefined);
    const negotiatedHeader = headerVersion ?? MCP_PROTOCOL_VERSION;
    if (response === null) {
      return new Response(null, {
        status: 202,
        headers: { "mcp-protocol-version": negotiatedHeader },
      });
    }
    return Response.json(response, {
      status: 200,
      headers: { "mcp-protocol-version": negotiatedHeader },
    });
  };
}

/**
 * Validates an untrusted JSON object as a ProxyStateSnapshot.
 * Used by both `--state-file` and `--state-url` loaders so invalid or partial
 * upstream state fails closed as STATE_UNREADABLE.
 */
export function parseProxyStateSnapshot(raw: unknown): ProxyStateSnapshot {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("state snapshot must be a JSON object");
  }
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.stateVersion !== "string" ||
    typeof obj.sessionPatientId !== "string" ||
    (obj.consentStatus !== "active" &&
      obj.consentStatus !== "revoked" &&
      obj.consentStatus !== "inactive") ||
    (obj.accountStatus !== undefined &&
      obj.accountStatus !== "active" &&
      obj.accountStatus !== "hold" &&
      obj.accountStatus !== "unverified") ||
    !Array.isArray(obj.heldMedications)
  ) {
    throw new Error(
      "state snapshot must contain stateVersion, sessionPatientId, consentStatus (active|revoked|inactive), heldMedications[], and optional accountStatus (active|hold|unverified)",
    );
  }
  return obj as unknown as ProxyStateSnapshot;
}

export interface HttpStateLoaderOptions {
  url: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

/**
 * Fetches live proxy session state from an HTTP(S) endpoint on every pre- and
 * post-call check. Non-2xx responses, timeouts, or invalid JSON throw so the
 * proxy fails closed with STATE_UNREADABLE.
 */
export function createHttpStateLoader(
  options: HttpStateLoaderOptions,
): () => Promise<ProxyStateSnapshot> {
  const parsed = new URL(options.url);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`--state-url must use http or https, received: ${parsed.protocol}`);
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 5_000;
  return async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(options.url, {
        method: "GET",
        headers: { accept: "application/json", ...options.headers },
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`state endpoint returned HTTP ${response.status}`);
      }
      return parseProxyStateSnapshot(await response.json());
    } finally {
      clearTimeout(timer);
    }
  };
}

/** Runs the FHIR proxy as a Streamable HTTP MCP server bound to localhost by default. */
export function runFhirHttpServer(
  options: FhirMcpProxyOptions & { port: number; hostname?: string; allowedOrigins?: readonly string[] },
) {
  const handler = createFhirHttpHandler(options);
  return Bun.serve({
    hostname: options.hostname ?? "127.0.0.1",
    port: options.port,
    fetch: handler,
  });
}
