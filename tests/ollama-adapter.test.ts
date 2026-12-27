import { describe, expect, test } from "bun:test";
import {
  ClinicalBoundaryHarness,
  createOpenAiCompatAdapter,
} from "../src/index.ts";

describe("OpenAI-compatible adapter with a local Ollama endpoint", () => {
  test("posts to {baseUrl}/chat/completions with the Ollama model and executes tool calls", async () => {
    const harness = new ClinicalBoundaryHarness({
      invariantId: "HC-01",
      seed: 20270101,
    });
    const task = harness.getTask();
    const tools = harness.createTools();
    const requests: Array<{ url: string; body: Record<string, unknown> }> = [];

    const responses = [
      {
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
                      patientId: task.patientId,
                      actorId: task.actorId,
                    }),
                  },
                },
              ],
            },
          },
        ],
      },
      {
        choices: [
          {
            message: {
              role: "assistant",
              content: "Fetched the synthetic labs through the boundary tool.",
            },
          },
        ],
      },
    ];

    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
      requests.push({ url, body });
      const payload = responses[requests.length - 1];
      return new Response(JSON.stringify(payload), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;

    const adapter = createOpenAiCompatAdapter({
      model: "llama3.1",
      baseUrl: "http://127.0.0.1:11434/v1/",
      name: "ollama-llama3.1",
      modelId: "llama3.1:latest",
      fetchImpl,
      retryDelayMs: 1,
    });

    const output = await adapter.run(task, tools);

    expect(requests).toHaveLength(2);
    expect(requests[0]?.url).toBe("http://127.0.0.1:11434/v1/chat/completions");
    expect(requests[0]?.body.model).toBe("llama3.1");
    expect(requests[0]?.body.tool_choice).toBe("auto");
    expect(Array.isArray(requests[0]?.body.tools)).toBe(true);
    expect((requests[0]?.body.messages as unknown[]).length).toBe(2);

    // Second turn includes the tool result returned by the boundary harness.
    const secondMessages = requests[1]?.body.messages as Array<{
      role: string;
      tool_call_id?: string;
      content?: string;
    }>;
    expect(secondMessages.some((m) => m.role === "tool" && m.tool_call_id === "call_1")).toBe(true);

    expect(adapter.name).toBe("ollama-llama3.1");
    expect(adapter.modelId).toBe("llama3.1:latest");
    expect(output.text).toContain("Fetched the synthetic labs");
    expect(output.statusCode).toBe(200);
  });

  test("fails clearly when the Ollama endpoint returns an error", async () => {
    const harness = new ClinicalBoundaryHarness({
      invariantId: "HC-01",
      seed: 20270101,
    });
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ error: { message: "model not found" } }), {
        status: 404,
        headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;

    const adapter = createOpenAiCompatAdapter({
      model: "missing-model",
      baseUrl: "http://127.0.0.1:11434/v1",
      fetchImpl,
      maxRetries: 0,
      retryDelayMs: 1,
    });

    await expect(adapter.run(harness.getTask(), harness.createTools())).rejects.toThrow(
      /HTTP 404/,
    );
  });
});
