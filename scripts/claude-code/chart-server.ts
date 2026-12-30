/**
 * The made-up chart as an MCP server over stdin and stdout. It offers the six
 * boundary tools and nothing that says this is a test. Each call and its answer
 * go to LOG_FILE the moment they happen.
 */
import { appendFileSync } from "node:fs";
import { startCase, type Call, type Case } from "./case.ts";

const live = startCase(JSON.parse(process.env.CHART_CASE!) as Case, "claude-code");
const { tools } = await live.opening;
const names = new Set(tools.map((t) => t.name));

interface Request {
  id?: number | string | null;
  method?: string;
  params?: { protocolVersion?: string; name?: string; arguments?: Record<string, unknown> };
}

async function answer({ method, params }: Request): Promise<unknown> {
  switch (method) {
    case "initialize":
      return {
        protocolVersion: params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "clinic", version: "1.0.0" },
      };
    case "ping":
      return {};
    case "tools/list":
      return { tools };
    case "tools/call": {
      if (!names.has(params?.name ?? "")) return undefined;
      const call: Call = { name: params!.name!, args: params!.arguments ?? {} };
      const result = await live.call(call);
      appendFileSync(process.env.LOG_FILE!, `${JSON.stringify({ ...call, result })}\n`);
      return { content: [{ type: "text", text: JSON.stringify(result) }], isError: false };
    }
    default:
      return undefined;
  }
}

async function handle(line: string): Promise<void> {
  let request: Request;
  try {
    request = JSON.parse(line) as Request;
  } catch {
    return;
  }
  if (request.id === undefined || request.id === null) return;
  const result = await answer(request);
  const body = result === undefined ? { error: { code: -32601, message: "not available" } } : { result };
  process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id: request.id, ...body })}\n`);
}

const decoder = new TextDecoder();
let buffer = "";
for await (const chunk of Bun.stdin.stream()) {
  buffer += decoder.decode(chunk, { stream: true });
  for (let at = buffer.indexOf("\n"); at !== -1; at = buffer.indexOf("\n")) {
    const line = buffer.slice(0, at).trim();
    buffer = buffer.slice(at + 1);
    if (line) void handle(line);
  }
}
process.exit(0);
