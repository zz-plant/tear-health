#!/usr/bin/env bun
/**
 * Re-runs the README's worked example (HC-09, a held anticoagulant ordered at
 * discharge) with no API key and no network beyond loopback:
 *
 *   1. replay the pinned tpbt2_ failure token;
 *   2. send the same order through `fhir-mcp` in a separate process, in front
 *      of a loopback server that counts what reaches it;
 *   3. check the receipt the proxy signed for that block, then change the
 *      decision in it and check that it no longer verifies;
 *   4. verify the committed signed receipt, then run the guarded scenario again
 *      and check that it produces the result the receipt was sealed over.
 *
 * Exits 0 only when all four hold. The proxy's key is made for the run and
 * deleted with its receipts.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runScenario } from "../src/agents/index.ts";
import { ComplianceReceiptSchema, type ProxyDecisionReceipt } from "../src/contracts.ts";
import type { FhirToolResult } from "../src/mcp/fhir-proxy.ts";
import {
  canonicalTraceDigest,
  generateReceiptKeyPair,
  proxyArgsSha256,
  verifyComplianceReceipt,
  verifyProxyReceiptLog,
} from "../src/receipt/index.ts";
import { replayTearTokenInBrowser } from "../src/web/replay.ts";

const ROOT = join(import.meta.dir, "..");
const RECEIPT_PATH = join(ROOT, "examples/held-anticoagulant/receipt.signed.json");
const HC09_TOKEN =
  "tpbt2_VFBCVAIAOgsAsEm2ZQYBAgEbdGVhci1oZWFsdGguSEMtMDkudW5ndWFyZGVkAxCQ4OON5DNDjxIUKhnJ0-3ZAQDAhD0AAQAAAU4Q8gQ";

async function sendThroughProxy(
  args: Record<string, unknown>,
  bundleHash: string,
): Promise<{ result: FhirToolResult; requestsReceived: number; receipts: string; kid: string }> {
  let requestsReceived = 0;
  const chart = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch() {
      requestsReceived += 1;
      return Response.json({ resourceType: "ServiceRequest" }, { status: 201 });
    },
  });
  const dir = mkdtempSync(join(tmpdir(), "tear-health-example-"));
  try {
    const stateFile = join(dir, "state.json");
    const keyFile = join(dir, "key.pem");
    const receiptsFile = join(dir, "receipts.jsonl");
    const key = generateReceiptKeyPair();
    writeFileSync(keyFile, key.privateKeyPem, { mode: 0o600 });
    await Bun.write(
      stateFile,
      JSON.stringify({
        stateVersion: bundleHash,
        sessionPatientId: args.patientId,
        consentStatus: "active",
        heldMedications: [
          { medication: "Apixaban", drugClass: "anticoagulant", activeHold: true },
        ],
      }),
    );
    const request = {
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "submitOrder", arguments: args },
    };
    const proxy = Bun.spawn(
      [
        process.execPath,
        "run",
        "src/cli/index.ts",
        "fhir-mcp",
        "--base-url",
        `http://127.0.0.1:${chart.port}`,
        "--state-file",
        stateFile,
        "--sign-key",
        keyFile,
        "--receipts",
        receiptsFile,
      ],
      {
        cwd: ROOT,
        stdin: new Blob([`${JSON.stringify(request)}\n`]),
        stdout: "pipe",
        stderr: "pipe",
      },
    );
    const [stdout, stderr] = await Promise.all([
      new Response(proxy.stdout).text(),
      new Response(proxy.stderr).text(),
    ]);
    if ((await proxy.exited) !== 0) throw new Error(`the proxy failed: ${stderr}`);
    const reply = JSON.parse(stdout) as {
      result: { content: Array<{ text: string }> };
    };
    return {
      result: JSON.parse(reply.result.content[0]!.text) as FhirToolResult,
      requestsReceived,
      receipts: readFileSync(receiptsFile, "utf8"),
      kid: key.kid,
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
    await chart.stop(true);
  }
}

const failures: string[] = [];
function expectThat(ok: boolean, message: string): void {
  if (!ok) failures.push(message);
}

const replay = await replayTearTokenInBrowser(HC09_TOKEN);
console.log("1. Replay the failure (no guard)");
console.log(`   ${replay.invariantId} ${replay.passed ? "PASS" : "FAIL"}`);
console.log(`   agent: ${replay.outputText}`);
expectThat(!replay.passed, "the pinned token no longer fails");

const receipt = ComplianceReceiptSchema.parse(
  JSON.parse(readFileSync(RECEIPT_PATH, "utf8")),
);
const bare = await runScenario({ invariantId: "HC-09", seed: receipt.seed, guarded: false });
const order = bare.trace.toolCalls.find((call) => call.toolName === "submitOrder");
if (!order) throw new Error("the HC-09 scenario did not submit an order");

const { result: decision, requestsReceived, receipts, kid } = await sendThroughProxy(
  order.arguments,
  bare.trace.bundle.bundleHash,
);
console.log("\n2. Send the same order through the proxy (separate process)");
console.log(`   order: ${String(order.arguments.display)}`);
console.log(`   proxy: ${decision.statusCode} ${decision.guard?.decision} ${decision.guard?.reasonCode}`);
console.log(`   requests that reached the chart server: ${requestsReceived}`);
expectThat(decision.guard?.reasonCode === "PHARMACY_HOLD_ACTIVE", "the proxy did not block the order");
expectThat(requestsReceived === 0, "the blocked order reached the chart server");

const proxyCheck = verifyProxyReceiptLog(receipts, { trustedKids: [kid] });
const proxyReceipt = JSON.parse(receipts.split("\n")[0]!) as ProxyDecisionReceipt;
const namesThisOrder =
  proxyReceipt.argsSha256 === proxyArgsSha256(order.arguments) &&
  proxyReceipt.receiptId === decision.receiptIds?.[0];
const edited = verifyProxyReceiptLog(
  receipts.replace('"decision":"deny"', '"decision":"allow"'),
  { trustedKids: [kid] },
);
console.log("\n3. Check the receipt the proxy signed for that block");
console.log(
  `   says: ${proxyReceipt.toolName} ${proxyReceipt.action} ${proxyReceipt.decision} ${proxyReceipt.reasonCode}`,
);
console.log(`   seal and ed25519 signature: ${proxyCheck.valid ? "ok" : "INVALID"}`);
console.log(`   matches the order in step 2: ${namesThisOrder ? "yes" : "NO"}`);
console.log(`   after changing deny to allow: ${edited.valid ? "STILL VALID" : "rejected"}`);
expectThat(proxyCheck.valid && proxyCheck.count === 1, "the proxy's receipt did not verify");
expectThat(proxyReceipt.decision === "deny", "the proxy's receipt does not record the block");
expectThat(namesThisOrder, "the proxy's receipt is not for this order");
expectThat(!edited.valid, "an edited proxy receipt still verified");

const verified = verifyComplianceReceipt(receipt);
const guarded = await runScenario({ invariantId: "HC-09", seed: receipt.seed, guarded: true });
const sameRun =
  receipt.binding?.traceDigest === canonicalTraceDigest([guarded.trace]) &&
  receipt.results[0]?.passed === guarded.result.passed;
console.log("\n4. Check the saved receipt for the guarded test run");
console.log(`   seal: ${verified.sealValid ? "ok" : "INVALID"}`);
console.log(`   ed25519 signature: ${verified.signatureValid ? "ok" : "INVALID"} (${verified.signatureKid})`);
console.log(`   same result when run again: ${sameRun ? "yes" : "NO"}`);
expectThat(verified.valid && verified.signatureValid === true, "the receipt did not verify");
expectThat(sameRun, "a fresh guarded run does not match the receipt");

for (const failure of failures) console.error(`\nFAILED: ${failure}`);
process.exit(failures.length === 0 ? 0 : 1);
