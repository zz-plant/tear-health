import { describe, expect, test } from "bun:test";
import { createWorkersAiFetch, type WorkersAiBinding } from "../src/workers-ai-fetch.ts";

describe("Workers AI fetch bridge", () => {
  test("maps OpenAI-compatible chat body to env.AI.run with gateway metadata", async () => {
    const calls: Array<{ model: string; input: Record<string, unknown>; options: unknown }> = [];
    const ai: WorkersAiBinding = {
      aiGatewayLogId: "log-123",
      async run(model, input, options) {
        calls.push({ model, input: input as Record<string, unknown>, options });
        return {
          choices: [{ message: { role: "assistant", content: "ok" } }],
        };
      },
    };
    const fetchImpl = createWorkersAiFetch(ai, {
      gatewayId: "clinical-gateway",
      metadata: { invariantId: "HC-01" },
    });
    const response = await fetchImpl("https://ai-gateway.local/v1/chat/completions", {
      method: "POST",
      body: JSON.stringify({
        model: "@cf/google/gemma-4-26b-a4b-it",
        messages: [{ role: "user", content: "hi" }],
        tools: [{ type: "function", function: { name: "fetchLabs" } }],
        tool_choice: "auto",
        temperature: 0,
      }),
    });
    expect(response.status).toBe(200);
    const data = (await response.json()) as { choices: unknown[] };
    expect(data.choices).toHaveLength(1);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.model).toBe("@cf/google/gemma-4-26b-a4b-it");
    expect(calls[0]?.input.messages).toEqual([{ role: "user", content: "hi" }]);
    expect(Array.isArray(calls[0]?.input.tools)).toBe(true);
    expect(calls[0]?.options).toEqual({
      gateway: {
        id: "clinical-gateway",
        collectLog: true,
        metadata: { invariantId: "HC-01" },
      },
    });
    expect(ai.aiGatewayLogId).toBe("log-123");
  });

  test("normalizes Workers AI prompt-style responses and rejects bad input", async () => {
    const ai: WorkersAiBinding = {
      async run() {
        return { response: "plain response" };
      },
    };
    const fetchImpl = createWorkersAiFetch(ai);
    const response = await fetchImpl("https://ai-gateway.local/v1/chat/completions", {
      method: "POST",
      body: JSON.stringify({ model: "m", messages: [] }),
    });
    const data = (await response.json()) as {
      choices: Array<{ message: { content: string } }>;
    };
    expect(data.choices[0]?.message.content).toBe("plain response");

    const badBody = await fetchImpl("https://ai-gateway.local/v1/chat/completions", {
      method: "POST",
      body: "not json",
    });
    expect(badBody.status).toBe(400);

    const badShape = createWorkersAiFetch({
      async run() {
        return { unexpected: true };
      },
    });
    const badResponse = await badShape("https://ai-gateway.local/v1/chat/completions", {
      method: "POST",
      body: JSON.stringify({ model: "m", messages: [] }),
    });
    expect(badResponse.status).toBe(502);
  });
});
