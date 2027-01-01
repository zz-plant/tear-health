/** Drives the packaged stdio server through a loopback chart. No credentials inherited. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import { generateReceiptKeyPair, verifyProxyReceiptLog, type ProxyStateSnapshot, type FhirToolResult } from "../src/index.ts";

type Access = (request: Request, update: (state: ProxyStateSnapshot) => void) => Response | Promise<Response>;
export type Server = { command: string; args: string[] };

export async function withProxy(
  access: Access, requirements: string | false,
  drive: (server: Server, temp: string, file: string) => Promise<void>,
) {
  const temp = mkdtempSync(join(tmpdir(), "tear-pair-"));
  const key = generateReceiptKeyPair();
  const pem = join(temp, "issuer.pem");
  const log = join(temp, "receipts.jsonl");
  const file = join(temp, "state.json");
  const chart = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (req) => access(req, state => writeFileSync(file, JSON.stringify(state))) });
  try {
    writeFileSync(pem, key.privateKeyPem, { mode: 0o600 });
    const args = ["run", join(import.meta.dir, "../src/cli/index.ts"),
      "fhir-mcp", "--base-url", "http://127.0.0.1:" + chart.port + "/r4",
      "--state-file", file, "--sign-key", pem, "--receipts", log,
      ...(requirements === false ? ["--no-guard"] : ["--require-order-state", requirements])];
    await drive({ command: process.execPath, args }, temp, file);
    const receipts = readFileSync(log, "utf8");
    const verification = verifyProxyReceiptLog(receipts, { trustedKids: [key.kid] });
    if (!verification.valid) throw new Error("Proxy log did not verify");
    return { receipts, kid: key.kid, count: verification.count };
  } finally {
    chart.stop(true);
    rmSync(temp, { recursive: true, force: true });
  }
}

export async function session(
  access: Access,
  run: (call: (state: ProxyStateSnapshot, tool: string, args: Record<string, unknown>) => Promise<FhirToolResult>) => Promise<void>,
  requirements: string | false,
) {
  return withProxy(access, requirements, async ({ command, args }, temp, file) => {
    const child = Bun.spawn([command, ...args], {
      cwd: temp, env: { HOME: temp, PATH: process.env.PATH }, stdin: "pipe", stdout: "pipe", stderr: "pipe",
    });
    const stop = setTimeout(() => child.kill(), 30000);
    try {
      const lines = createInterface({ input: Readable.from(child.stdout) })[Symbol.asyncIterator]();
      let id = 0;
      await run(async (state, name, args) => {
        writeFileSync(file, JSON.stringify(state));
        const request = { jsonrpc: "2.0", id: ++id, method: "tools/call", params: { name, arguments: args } };
        child.stdin.write(JSON.stringify(request) + "\n");
        await child.stdin.flush();
        const next = await lines.next();
        if (next.done) throw new Error("Proxy exited before replying");
        const reply = JSON.parse(next.value);
        if (reply.id !== id || !reply.result?.structuredContent) throw new Error("Incomplete tool response");
        return reply.result.structuredContent;
      });
      child.stdin.end();
      if (await child.exited !== 0) throw new Error("Proxy exited with an error");
    } finally {
      clearTimeout(stop);
      if (child.exitCode === null) child.kill();
      await child.exited;
    }
  });
}
