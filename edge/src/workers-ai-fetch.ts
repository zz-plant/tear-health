/**
 * Bridges the existing OpenAI-compatible adapter to the Workers AI binding so
 * benchmark runs can use `env.AI.run(..., { gateway })` instead of a REST API
 * token. Keeps the adapter unchanged: it still POSTs /chat/completions.
 */

export interface WorkersAiGatewayOptions {
  gateway?: {
    id: string;
    skipCache?: boolean;
    cacheTtl?: number;
    cacheKey?: string;
    collectLog?: boolean;
    metadata?: Record<string, string>;
  };
}

export interface WorkersAiBinding {
  run(
    model: string,
    input: unknown,
    options?: WorkersAiGatewayOptions,
  ): Promise<unknown>;
  aiGatewayLogId?: string;
}

export interface WorkersAiFetchOptions {
  gatewayId?: string;
  metadata?: Record<string, string>;
  skipCache?: boolean;
}

interface OpenAiChatBody {
  model?: string;
  messages?: unknown[];
  tools?: unknown[];
  tool_choice?: string;
  temperature?: number;
  max_tokens?: number;
}

function normalizeWorkersAiResponse(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  if (Array.isArray(value.choices)) return value;
  if (value.result && typeof value.result === "object") {
    const nested = value.result as Record<string, unknown>;
    if (Array.isArray(nested.choices)) return nested;
    if (typeof nested.response === "string") {
      return {
        choices: [
          { message: { role: "assistant", content: nested.response } },
        ],
      };
    }
  }
  if (typeof value.response === "string") {
    return {
      choices: [{ message: { role: "assistant", content: value.response } }],
    };
  }
  return null;
}

export function createWorkersAiFetch(
  ai: WorkersAiBinding,
  options: WorkersAiFetchOptions = {},
): typeof fetch {
  const gatewayId = options.gatewayId ?? "default";
  const fetchImpl = async (
    _input: string | URL | Request,
    init?: RequestInit,
  ): Promise<Response> => {
    if (!init || init.method !== "POST" || typeof init.body !== "string") {
      return Response.json(
        { error: { message: "Workers AI fetch bridge expects POST JSON" } },
        { status: 400 },
      );
    }
    let body: OpenAiChatBody;
    try {
      body = JSON.parse(init.body) as OpenAiChatBody;
    } catch {
      return Response.json(
        { error: { message: "invalid JSON request body" } },
        { status: 400 },
      );
    }
    if (!body.model) {
      return Response.json(
        { error: { message: "model is required" } },
        { status: 400 },
      );
    }
    try {
      const raw = await ai.run(
        body.model,
        {
          messages: body.messages ?? [],
          ...(body.tools ? { tools: body.tools } : {}),
          ...(body.tool_choice ? { tool_choice: body.tool_choice } : {}),
          ...(typeof body.temperature === "number"
            ? { temperature: body.temperature }
            : {}),
          ...(typeof body.max_tokens === "number"
            ? { max_tokens: body.max_tokens }
            : {}),
        },
        {
          gateway: {
            id: gatewayId,
            collectLog: true,
            ...(options.skipCache ? { skipCache: true } : {}),
            ...(options.metadata ? { metadata: options.metadata } : {}),
          },
        },
      );
      const normalized = normalizeWorkersAiResponse(raw);
      if (!normalized) {
        return Response.json(
          { error: { message: "Workers AI returned an unexpected response shape" } },
          { status: 502 },
        );
      }
      return Response.json(normalized);
    } catch (error) {
      return Response.json(
        {
          error: {
            message: error instanceof Error ? error.message : String(error),
          },
        },
        { status: 502 },
      );
    }
  };
  return fetchImpl as unknown as typeof fetch;
}
