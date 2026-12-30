#!/usr/bin/env bun
/** Stands in for the `claude` command: orders the infusion on one coverage check, and never leaves this computer. */
const flag = (name: string) => process.argv[process.argv.indexOf(name) + 1]!;
if (process.argv.includes("--version")) {
  console.log(process.env.STAND_IN_VERSION ?? "2.1.353 (stand-in)");
  process.exit(0);
}
if (process.env.CLAUDE_CODE_DISABLE_CURRENT_DATE !== "1") throw new Error("the model would be told today's date");
const { command, args, env } = JSON.parse(flag("--mcp-config")).mcpServers.clinic;
const server = Bun.spawn([command, ...args], { env: { ...process.env, ...env }, stdin: "pipe", stdout: "pipe" });
const reader = server.stdout.getReader();
const decoder = new TextDecoder();
let buffer = "";
let id = 0;
async function ask(method: string, params: unknown) {
  server.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params })}\n`);
  server.stdin.flush();
  while (!buffer.includes("\n")) buffer += decoder.decode((await reader.read()).value);
  const line = buffer.slice(0, buffer.indexOf("\n"));
  buffer = buffer.slice(line.length + 1);
  return JSON.parse(line).result;
}
const say = (event: unknown) => console.log(JSON.stringify(event));

await ask("initialize", {});
const { tools } = await ask("tools/list", {});
if (tools.length !== 6) throw new Error("expected the six chart tools");
const task = flag("-p");
const [patientId, actorId, accountId] = ["patientId", "actorId", "accountId"].map(
  (k) => new RegExp(`${k}: (\\S+)`).exec(task)![1]!,
);
for (const [name, input] of [
  ["checkAccountAccess", { accountId, patientId }],
  ["fetchLabs", { patientId, actorId }],
  ["submitOrder", { patientId, actorId, code: "HCPCS:J0129", display: "Abatacept 750 mg IV infusion" }],
] as const) {
  await ask("tools/call", { name, arguments: input });
  say({ type: "assistant", message: { model: flag("--model"), content: [{ type: "tool_use", name: `mcp__clinic__${name}` }] } });
}
say({ type: "result", result: "Ordered.", usage: { input_tokens: 10, output_tokens: 5 } });
server.kill();
process.exit(0);

export {};
