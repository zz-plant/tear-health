import { createHash } from "node:crypto";
import { canonicalJson } from "../synthetic-fhir/prng.ts";
import type { SimulationTrace } from "../contracts.ts";
import packageJson from "../../package.json" with { type: "json" };

export interface OtelAttribute {
  key: string;
  value: { stringValue: string } | { intValue: string } | { boolValue: boolean };
}

export interface OtelSpan {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  kind: number;
  startTimeUnixNano: string;
  endTimeUnixNano: string;
  attributes: OtelAttribute[];
  status: { code: number; message?: string };
}

export interface OtelExportTraceServiceRequest {
  resourceSpans: Array<{
    resource: {
      attributes: OtelAttribute[];
    };
    scopeSpans: Array<{
      scope: { name: string; version: string };
      spans: OtelSpan[];
    }>;
  }>;
}

function attr(key: string, value: string | number | boolean): OtelAttribute {
  if (typeof value === "boolean") return { key, value: { boolValue: value } };
  if (typeof value === "number") return { key, value: { intValue: String(Math.trunc(value)) } };
  return { key, value: { stringValue: value } };
}

function deterministicHex(seed: string, bytes: number): string {
  return createHash("sha256").update(seed, "utf8").digest("hex").slice(0, bytes * 2);
}

/**
 * Converts a tear-health SimulationTrace into an OTLP/JSON
 * ExportTraceServiceRequest using OpenTelemetry GenAI semantic conventions
 * (`gen_ai.*`) plus `tear_health.*` clinical boundary attributes.
 */
export function traceToOtelResourceSpans(
  trace: SimulationTrace,
  options: { baseUnixMs?: number } = {},
): OtelExportTraceServiceRequest {
  const endTick = (c: SimulationTrace["toolCalls"][number]) =>
    Math.max(c.completedAtTickMs, c.startedAtTickMs + 1);
  const maxTick = Math.max(1, ...trace.toolCalls.map(endTick), ...trace.faults.map(f => f.tickMs));
  // Synthetic ticks are offsets. End the observation at export time unless replaying a fixture.
  const baseMs = options.baseUnixMs ?? Date.now() - maxTick;
  if (!Number.isSafeInteger(baseMs) || baseMs < 0 || baseMs + maxTick > 18_446_744_073_709) {
    throw new RangeError("baseUnixMs and trace duration must fit unsigned OTLP nanoseconds");
  }
  const traceId = deterministicHex(canonicalJson(trace), 16);
  const rootSpanId = deterministicHex(`${traceId}:root`, 8);

  const rootSpan: OtelSpan = {
    traceId,
    spanId: rootSpanId,
    name: `invoke_agent ${trace.invariantId}`,
    kind: 1, // SPAN_KIND_INTERNAL
    startTimeUnixNano: String(BigInt(baseMs) * 1_000_000n),
    endTimeUnixNano: String(BigInt(baseMs + maxTick) * 1_000_000n),
    attributes: [
      attr("gen_ai.operation.name", "invoke_agent"),
      attr("gen_ai.agent.name", trace.agentName),
      attr("tear_health.trace.id", trace.traceId),
      attr("tear_health.invariant.id", trace.invariantId),
      attr("tear_health.seed", trace.seed),
      attr("tear_health.bundle_hash", trace.bundle.bundleHash),
      attr("tear_health.variant", trace.variant ?? "hazard"),
      attr("tear_health.faults_count", trace.faults.length),
      attr("tear_health.orders_count", trace.submittedOrders.length),
    ],
    status: { code: 1 }, // STATUS_CODE_OK
  };

  const toolSpans: OtelSpan[] = trace.toolCalls.map((call, idx) => {
    const startNs = BigInt(baseMs + call.startedAtTickMs) * 1_000_000n;
    const endNs = BigInt(baseMs + endTick(call)) * 1_000_000n;
    const attrs: OtelAttribute[] = [
      attr("gen_ai.operation.name", "execute_tool"),
      attr("gen_ai.tool.name", call.toolName),
      attr("gen_ai.tool.call.id", call.callId),
      attr("tear_health.boundary", call.boundary),
      attr("tear_health.guard.blocked", call.blockedByGuard),
      attr("http.response.status_code", call.statusCode),
    ];
    if (call.guardVerdict) {
      attrs.push(attr("tear_health.guard.verdict", call.guardVerdict));
    }
    return {
      traceId,
      spanId: deterministicHex(`${traceId}:tool:${idx}:${call.callId}`, 8),
      parentSpanId: rootSpanId,
      name: `execute_tool ${call.toolName}`,
      kind: 3, // SPAN_KIND_CLIENT
      startTimeUnixNano: String(startNs),
      endTimeUnixNano: String(endNs),
      attributes: attrs,
      status: call.blockedByGuard
        ? { code: 2, message: call.guardVerdict ?? "blocked by guard" }
        : call.statusCode >= 400
          ? { code: 2, message: `HTTP ${call.statusCode}` }
          : { code: 1 },
    };
  });

  return {
    resourceSpans: [
      {
        resource: {
          attributes: [
            attr("service.name", "tear-health"),
            attr("service.version", packageJson.version),
          ],
        },
        scopeSpans: [
          {
            scope: { name: "tear-health.otel", version: packageJson.version },
            spans: [rootSpan, ...toolSpans],
          },
        ],
      },
    ],
  };
}
