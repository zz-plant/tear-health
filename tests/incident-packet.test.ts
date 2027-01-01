import { test, expect } from "bun:test";
import { readFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { incidentPacket } from "../src/receipt/incident.ts";

const root = join(import.meta.dir, "..");
const file = join(root, "benchmarks/claude-code/paired-orders.signed.jsonl");
const log = readFileSync(file, "utf8");
const trusted = ["ed25519:ad3a2719e74732da"];
const seal = "sha256:f49f1bedc64f62f6112a7b9eac0f0ebdfbc7421ba2f7e5585ca8babaf9e6c922";

test("review index joins outcomes by signed decision seal", () => {
  const packet = incidentPacket(log, trusted, seal);
  expect(packet.lastSealChecked).toBe(true);
  expect(packet.warnings).toEqual([]);
  expect(packet.blocked).toBe(2);
  expect(packet.forwarded).toBe(2);
  expect(packet.calls.map(c => c.result)).toEqual(["blocked", "returned", "blocked", "returned"]);
  expect(packet.calls.filter(c => c.reconcileWithChart)).toHaveLength(2);
  expect(packet.calls[1]?.outcome?.chartStatus).toBe(201);
  expect(packet.calls[0]?.state?.stateVersion).toBe("20270102-denied");
  expect(JSON.stringify(packet)).not.toContain("Abatacept");
});

test("truncation keeps unresolved writes visible and fails against the archived seal", () => {
  const prefix = log.trimEnd().split("\n").slice(0, -1).join("\n") + "\n";
  const incomplete = incidentPacket(prefix, trusted);
  expect(incomplete.warnings).toHaveLength(2);
  expect(incomplete.calls.at(-1)).toMatchObject({ result: "missing_outcome", reconcileWithChart: true });
  expect(() => incidentPacket(prefix, trusted, seal)).toThrow();
  expect(() => incidentPacket(log, [])).toThrow();
  expect(() => incidentPacket(log, ["unknown"])).toThrow();
  expect(() => incidentPacket(log.replace("deny", "allow"), trusted)).toThrow();
});

test("CLI refuses missing trust and never overwrites evidence", () => {
  const dir = mkdtempSync(join(tmpdir(), "incident-"));
  try {
    const out = join(dir,"packet.json");
    const run = (...args: string[]) => Bun.spawnSync([process.execPath, "run", "src/cli/index.ts",
      "incident-packet", "--receipt", file, "--out", out, ...args], { cwd: root });
    expect(run().exitCode).toBe(2);
    expect(run("--trusted-kid", trusted[0]!, "--last-seal", seal).exitCode).toBe(0);
    expect(JSON.parse(readFileSync(out, "utf8")).lastSeal).toBe(seal);
    writeFileSync(out, "existing");
    expect(run("--trusted-kid", trusted[0]!).exitCode).toBe(2);
    expect(readFileSync(out, "utf8")).toBe("existing");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
