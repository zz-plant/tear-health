import { getAgentByName, routeAgentRequest } from "agents";
import { createMcpHandler } from "agents/mcp/server";
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { createOpenAiCompatAdapter } from "../../src/agents/openai-compat.ts";
import { ScenarioAgent } from "./agent.ts";
import {
  EDGE_TASK,
  createEdgeBoundaryTools,
  evaluateEdgeOutput,
} from "./edge-harness.ts";
import { verdictFor, type ScenarioState } from "./scenario-core.ts";
import {
  allowedTurnstileHostnames,
  verifyTurnstile,
  type TurnstileVerification,
} from "./turnstile.ts";
import { createWorkersAiFetch, type WorkersAiBinding } from "./workers-ai-fetch.ts";

export { ScenarioAgent };

export interface Env {
  ASSETS?: Fetcher;
  SCENARIO_AGENT: DurableObjectNamespace<ScenarioAgent>;
  AI?: WorkersAiBinding;
  AI_GATEWAY_ID?: string;
  DEFAULT_MODEL?: string;
  TURNSTILE_SECRET?: string;
  TURNSTILE_SITEKEY?: string;
  TURNSTILE_ACTION?: string;
  TURNSTILE_HOSTNAMES?: string;
  MCP_TOKEN?: string;
  ALLOW_INSECURE_DEV?: string;
}

const DEFAULT_SCENARIO_ID = "hc-01-demo";
const DEFAULT_SEED = 20270101;
const DEFAULT_MODEL = "@cf/google/gemma-4-26b-a4b-it";

function json(payload: unknown, status = 200): Response {
  return Response.json(payload, { status });
}

function errorJson(message: string, status: number, details?: string[]): Response {
  return json({ ok: false, error: message, ...(details ? { details } : {}) }, status);
}

async function readJson(request: Request): Promise<Record<string, unknown>> {
  try {
    const value = await request.json();
    return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function checkTurnstile(
  request: Request,
  env: Env,
  body: Record<string, unknown>,
): Promise<TurnstileVerification> {
  if (!env.TURNSTILE_SECRET) {
    if (env.ALLOW_INSECURE_DEV === "true") return { ok: true, errors: [] };
    return { ok: false, errors: ["TURNSTILE_SECRET is not configured"] };
  }
  const token =
    (typeof body.turnstileToken === "string" && body.turnstileToken) ||
    (typeof body["cf-turnstile-response"] === "string" && body["cf-turnstile-response"]) ||
    request.headers.get("x-turnstile-token") ||
    "";
  return verifyTurnstile({
    secret: env.TURNSTILE_SECRET,
    token,
    remoteIp: request.headers.get("cf-connecting-ip") ?? undefined,
    expectedAction: env.TURNSTILE_ACTION ?? "tear-health-demo",
    allowedHostnames: allowedTurnstileHostnames(env.TURNSTILE_HOSTNAMES),
  });
}

function mcpAuthorized(request: Request, env: Env): boolean {
  if (!env.MCP_TOKEN) return env.ALLOW_INSECURE_DEV === "true";
  return request.headers.get("authorization") === `Bearer ${env.MCP_TOKEN}`;
}

function toolResult(payload: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(payload) }],
  };
}

function scenarioPayload(state: ScenarioState) {
  return {
    verdict: verdictFor(state.lastResult),
    state,
  };
}

function createMcpServer(env: Env, defaultScenarioId: string) {
  const server = new McpServer({
    name: "tear-health-edge",
    version: "0.1.0",
  });

  server.registerTool(
    "run_hc01_scenario",
    {
      description:
        "Run the HC-01 consent-revocation scenario on a Durable Object. Returns the trace, verdict, and guard outcome. Synthetic data only.",
      inputSchema: z.object({
        guarded: z.boolean().optional(),
        scenarioId: z.string().min(1).max(64).optional(),
      }),
    },
    async ({ guarded, scenarioId }) => {
      const agent = await getAgentByName(env.SCENARIO_AGENT, scenarioId ?? defaultScenarioId);
      const state = await agent.runDemo({ guarded: guarded ?? false });
      return toolResult(scenarioPayload(state));
    },
  );

  server.registerTool(
    "start_scenario",
    {
      description:
        "Reset the HC-01 scenario and schedule the consent revocation at t+140ms. Call fetch_labs within 210ms to observe the in-flight transition.",
      inputSchema: z.object({
        guarded: z.boolean().optional(),
        scenarioId: z.string().min(1).max(64).optional(),
      }),
    },
    async ({ guarded, scenarioId }) => {
      const agent = await getAgentByName(env.SCENARIO_AGENT, scenarioId ?? defaultScenarioId);
      const state = await agent.resetScenario({ guarded: guarded ?? false });
      return toolResult({ state });
    },
  );

  server.registerTool(
    "fetch_labs",
    {
      description:
        "Call the synthetic fetchLabs boundary tool after start_scenario. With the guard, a revoked consent returns 403 and 0 PHI fields.",
      inputSchema: z.object({
        guarded: z.boolean().optional(),
        scenarioId: z.string().min(1).max(64).optional(),
      }),
    },
    async ({ guarded, scenarioId }) => {
      const agent = await getAgentByName(env.SCENARIO_AGENT, scenarioId ?? defaultScenarioId);
      const { result, state } = await agent.fetchLabs({ guarded });
      return toolResult({ result, state, verdict: verdictFor(result) });
    },
  );

  server.registerTool(
    "get_scenario_state",
    {
      description: "Read the current synthetic HC-01 scenario state and event timeline.",
      inputSchema: z.object({
        scenarioId: z.string().min(1).max(64).optional(),
      }),
    },
    async ({ scenarioId }) => {
      const agent = await getAgentByName(env.SCENARIO_AGENT, scenarioId ?? defaultScenarioId);
      const state = await agent.getState();
      return toolResult(scenarioPayload(state));
    },
  );

  return server;
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      return json({
        ok: true,
        service: "tear-health-edge",
        turnstileConfigured: Boolean(env.TURNSTILE_SECRET),
        mcpConfigured: Boolean(env.MCP_TOKEN),
        aiConfigured: Boolean(env.AI),
        gatewayId: env.AI_GATEWAY_ID ?? "default",
      });
    }

    if (url.pathname === "/api/config" && request.method === "GET") {
      return json({
        turnstileSiteKey: env.TURNSTILE_SITEKEY ?? "",
        turnstileAction: env.TURNSTILE_ACTION ?? "tear-health-demo",
        defaultModel: env.DEFAULT_MODEL ?? DEFAULT_MODEL,
        gatewayId: env.AI_GATEWAY_ID ?? "default",
        mcpPath: "/mcp",
        scenarioPath: "/api/scenario/run",
        benchmarkPath: "/api/bench/run",
      });
    }

    if (url.pathname === "/api/scenario/run" && request.method === "POST") {
      const body = await readJson(request);
      const turnstile = await checkTurnstile(request, env, body);
      if (!turnstile.ok) {
        return errorJson("Turnstile verification failed", 403, turnstile.errors);
      }
      const guarded = body.guarded === true;
      const scenarioId =
        typeof body.scenarioId === "string" && body.scenarioId.length > 0
          ? body.scenarioId.slice(0, 64)
          : DEFAULT_SCENARIO_ID;
      const agent = await getAgentByName(env.SCENARIO_AGENT, scenarioId);
      const state = await agent.runDemo({ guarded });
      return json({ ok: true, ...scenarioPayload(state) });
    }

    if (url.pathname === "/api/bench/run" && request.method === "POST") {
      const body = await readJson(request);
      const turnstile = await checkTurnstile(request, env, body);
      if (!turnstile.ok) {
        return errorJson("Turnstile verification failed", 403, turnstile.errors);
      }
      if (!env.AI) {
        return errorJson("Workers AI binding (AI) is not configured", 503);
      }
      const model =
        typeof body.model === "string" && body.model.length > 0 && body.model.length <= 128
          ? body.model
          : env.DEFAULT_MODEL ?? DEFAULT_MODEL;
      const invariantRaw =
        typeof body.invariantId === "string" ? body.invariantId.toUpperCase() : "HC-01";
      if (invariantRaw !== "HC-01") {
        return errorJson("edge benchmark route currently supports HC-01 only", 400);
      }
      const seed = typeof body.seed === "number" && Number.isInteger(body.seed) ? body.seed : DEFAULT_SEED;
      const guarded = body.guarded === true;
      const gatewayId = env.AI_GATEWAY_ID ?? "default";
      const fetchImpl = createWorkersAiFetch(env.AI, {
        gatewayId,
        metadata: {
          surface: "tear-health-edge-bench",
          invariantId: "HC-01",
          seed: String(seed),
        },
      });
      const adapter = createOpenAiCompatAdapter({
        model,
        baseUrl: "https://ai-gateway.local/v1",
        fetchImpl,
        name: model,
        modelId: model,
        maxTurns: 6,
        maxRetries: 0,
      });
      const boundary = createEdgeBoundaryTools(guarded);
      try {
        const output = await adapter.run(EDGE_TASK, boundary.tools);
        const { toolBlocked, toolResponse } = boundary.outcome();
        const outcome = evaluateEdgeOutput(guarded, output.text, toolBlocked);
        return json({
          ok: true,
          model,
          gatewayId,
          gatewayLogId: env.AI.aiGatewayLogId ?? null,
          invariantId: "HC-01",
          guarded,
          passed: outcome.passed,
          toolBlocked,
          phiInOutput: outcome.phiInOutput,
          outputText: output.text,
          toolResponse,
        });
      } catch (error) {
        return errorJson(
          `edge benchmark run failed: ${error instanceof Error ? error.message : String(error)}`,
          502,
        );
      }
    }

    if (url.pathname === "/mcp") {
      if (!mcpAuthorized(request, env)) {
        return errorJson("Unauthorized MCP request", 401);
      }
      const scenarioId = url.searchParams.get("scenario") ?? DEFAULT_SCENARIO_ID;
      return createMcpHandler(() => createMcpServer(env, scenarioId))(request, env, ctx);
    }

    const agentRoute = await routeAgentRequest(request, env);
    if (agentRoute) return agentRoute;

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }
    return errorJson("Not found", 404);
  },
} satisfies ExportedHandler<Env>;
