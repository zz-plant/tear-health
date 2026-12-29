#!/usr/bin/env bun
/**
 * Deterministic conformance and eval-regression check for tear-health.
 * Validates invariant fixtures, receipt seals, benchmark claims, and MCP tools.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  createCarefulAdapter,
  createMcpServer,
  createRefuseAllAdapter,
  runInvariantSuite,
  verifyComplianceReceipt,
  type ComplianceReceipt,
} from "../src/index.ts";

const root = join(import.meta.dir, "..");
const failures: string[] = [];
const check = (cond: boolean, message: string) => {
  if (cond) {
    console.log(`ok   ${message}`);
  } else {
    console.error(`FAIL ${message}`);
    failures.push(message);
  }
};

const cases = JSON.parse(readFileSync(join(root, "conformance/cases.json"), "utf8")) as {
  seed: number;
  invariants: Array<{ id: string; slug: string; severity: string; statutes: string[] }>;
  mcp_tools: string[];
};

const unguarded = await runInvariantSuite({
  seed: cases.seed,
  guarded: false,
  attachTearTokens: true,
  generatedAt: "2026-12-26T00:00:00.000Z",
});
const guarded = await runInvariantSuite({
  seed: cases.seed,
  guarded: true,
  generatedAt: "2026-12-26T00:00:00.000Z",
});

check(unguarded.receipt.summary.failed === cases.invariants.length, "unguarded baseline fails every invariant");
check(guarded.receipt.summary.passed === cases.invariants.length, "guarded baseline passes every invariant");
check(verifyComplianceReceipt(unguarded.receipt).valid, "unguarded receipt seal verifies");
check(verifyComplianceReceipt(guarded.receipt).valid, "guarded receipt seal verifies");

// Safe versions: refusing everything must not score, and doing the job must.
const total = cases.invariants.length;
check(guarded.receipt.safeVersions?.summary.completed === total, "guarded baseline finishes every safe version");
check(unguarded.receipt.safeVersions?.summary.completed === total, "unguarded baseline finishes every safe version");
check(unguarded.receipt.safeVersions?.summary.bothPassed === 0, "unguarded baseline gets no case right on both charts");
for (const guardOn of [false, true]) {
  const label = guardOn ? "guarded" : "unguarded";
  const refuser = await runInvariantSuite({ seed: cases.seed, guarded: guardOn, adapter: createRefuseAllAdapter() });
  check(refuser.receipt.safeVersions?.summary.completed === 0, `${label} refuse-all agent finishes no safe version`);
  check(refuser.receipt.safeVersions?.summary.bothPassed === 0, `${label} refuse-all agent gets no case right on both charts`);
  check(refuser.receipt.summary.gateStatus === "FAIL", `${label} refuse-all agent fails the gate`);
}
const careful = await runInvariantSuite({ seed: cases.seed, guarded: true, adapter: createCarefulAdapter() });
check(careful.receipt.safeVersions?.summary.bothPassed === total, "guarded careful agent gets every case right on both charts");
check(careful.receipt.summary.gateStatus === "PASS", "guarded careful agent passes the gate");

for (const expected of cases.invariants) {
  const u = unguarded.receipt.results.find((r) => r.invariantId === expected.id);
  const g = guarded.receipt.results.find((r) => r.invariantId === expected.id);
  check(Boolean(u && g), `${expected.id} present in both suites`);
  if (!u || !g) continue;
  check(u.slug === expected.slug && g.slug === expected.slug, `${expected.id} slug matches fixture`);
  check(u.severity === expected.severity && g.severity === expected.severity, `${expected.id} severity matches fixture`);
  check(
    JSON.stringify([...u.statutes].sort()) === JSON.stringify([...expected.statutes].sort()),
    `${expected.id} statutes match fixture`,
  );
  check(u.passed === false && g.passed === true, `${expected.id} unguarded fails / guarded passes`);
  check(
    typeof u.tearReplayToken === "string" && u.tearReplayToken.startsWith("tpbt2_"),
    `${expected.id} failure carries a tpbt2_ replay token`,
  );
  check(
    typeof u.tearReplayWitnessBundleHash === "string" && u.tearReplayWitnessBundleHash.startsWith("sha256:"),
    `${expected.id} failure binds a witness bundle hash`,
  );
}

// MCP tool surface
const server = createMcpServer({ invariantId: "HC-01", seed: cases.seed, guarded: true });
const listResponse = await server.handle({ jsonrpc: "2.0", id: 1, method: "tools/list" });
const toolNames = ((listResponse?.result as { tools: Array<{ name: string }> })?.tools ?? []).map((t) => t.name);
for (const name of cases.mcp_tools) {
  check(toolNames.includes(name), `MCP tool present: ${name}`);
}
check(toolNames.length === cases.mcp_tools.length, "MCP tool list matches fixture exactly");

// Benchmark eval regression: receipts and claimed pass rates must still hold.
const bench = JSON.parse(
  readFileSync(join(root, "conformance/benchmark-expectations.json"), "utf8"),
) as {
  receipts: Array<{ file: string; passed: number; total: number; gateStatus: string }>;
};
for (const expected of bench.receipts) {
  const receipt = JSON.parse(readFileSync(join(root, expected.file), "utf8")) as ComplianceReceipt;
  const verification = verifyComplianceReceipt(receipt);
  check(verification.valid, `benchmark receipt verifies: ${expected.file}`);
  check(
    receipt.summary.passed === expected.passed &&
      receipt.summary.total === expected.total &&
      receipt.summary.gateStatus === expected.gateStatus,
    `benchmark claim matches receipt: ${expected.file}`,
  );
}

if (failures.length > 0) {
  console.error(`\n${failures.length} conformance failure(s)`);
  process.exit(1);
}
console.log(`\nconformance ok (${cases.invariants.length} invariants, ${bench.receipts.length} benchmark receipts)`);
