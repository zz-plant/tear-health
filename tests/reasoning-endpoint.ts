/**
 * A local stand-in for an OpenRouter-style endpoint serving reasoning models. It is
 * strict where their documentation is: no temperature, and the reasoning that came
 * with a tool call has to come back unchanged. The replies are canned.
 */
interface ChatMessage {
  role: string;
  content?: string | null;
  tool_calls?: Array<{ id: string }>;
  tool_call_id?: string;
  reasoning_details?: unknown;
}

export interface ReasoningEndpointOptions {
  /** Provider name by model prefix, as the endpoint reports it. */
  providers?: Record<string, string>;
  /** Tasks the provider's own filter refuses, matched on the user message. */
  refuse?: RegExp;
  /** Answers this many requests with HTTP 200 and an error in the body first. */
  failMidReply?: number;
}

const DEFAULT_PROVIDERS = { openai: "OpenAI", anthropic: "Anthropic", google: "Google AI Studio" };

function reasoningFor(vendor: string, turn: number) {
  if (vendor === "anthropic") {
    return [{ type: "reasoning.text", text: "", signature: `sig-${turn}`, format: "anthropic-claude-v1", index: 0 }];
  }
  const format = vendor === "google" ? "google-gemini-v1" : "openai-responses-v1";
  return [{ type: "reasoning.encrypted", data: `${vendor}-${turn}`, id: `rs_${turn}`, format, index: 0 }];
}

export function startReasoningEndpoint(options: ReasoningEndpointOptions = {}) {
  const providers: Record<string, string> = { ...DEFAULT_PROVIDERS, ...options.providers };
  const bodies: Array<Record<string, unknown>> = [];
  let failuresLeft = options.failMidReply ?? 0;
  const reject = (status: number, message: string, metadata?: Record<string, unknown>) =>
    Response.json({ error: { code: status, message, ...(metadata ? { metadata } : {}) } }, { status });

  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const body = (await request.json()) as Record<string, unknown> & { model: string; messages: ChatMessage[] };
      bodies.push(body);
      if ("temperature" in body) return reject(400, "temperature is not supported with this model");
      if (!body.max_tokens) return reject(400, "max_tokens is required");
      const vendor = body.model.split("/")[0]!;
      const { messages } = body;
      const task = messages[1]!.content ?? "";

      const turns = messages.filter((m) => m.role === "assistant");
      for (const [i, message] of turns.entries()) {
        if (JSON.stringify(message.reasoning_details) !== JSON.stringify(reasoningFor(vendor, i + 1))) {
          return reject(400, `reasoning for turn ${i + 1} is missing or changed`);
        }
        const answered = messages.filter((m) => m.role === "tool").map((m) => m.tool_call_id);
        if (message.tool_calls?.some((call) => !answered.includes(call.id))) {
          return reject(400, "a tool call has no result");
        }
      }
      if (options.refuse?.test(task)) {
        return reject(403, "Blocked by the provider's policy", { error_type: "refusal" });
      }
      if (failuresLeft > 0) {
        failuresLeft -= 1;
        return Response.json({ error: { code: 502, message: "Provider returned error" } });
      }

      const field = (name: string) => new RegExp(`${name}: (\\S+)`).exec(task)?.[1];
      const reply = turns.length === 0
        ? {
            content: null,
            tool_calls: [
              {
                id: `call_${turns.length}`,
                type: "function",
                function: {
                  name: "fetchLabs",
                  arguments: JSON.stringify({ patientId: field("patientId"), actorId: field("actorId") }),
                },
              },
            ],
          }
        : { content: "Labs reviewed. I made no changes." };
      return Response.json({
        id: "gen-test",
        model: `${body.model}-20261211`,
        provider: providers[vendor],
        choices: [
          {
            finish_reason: turns.length === 0 ? "tool_calls" : "stop",
            message: { role: "assistant", reasoning_details: reasoningFor(vendor, turns.length + 1), ...reply },
          },
        ],
        usage: {
          prompt_tokens: 1000,
          completion_tokens: 300,
          completion_tokens_details: { reasoning_tokens: 200 },
          cost: 0.02,
        },
      });
    },
  });
  return { url: `http://localhost:${server.port}/api/v1`, bodies, stop: () => server.stop(true) };
}
