import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { sandbox } from "../scripts/smart-sandbox.ts";
import { incidentPacket } from "../src/receipt/incident.ts";

test("offline proxy exercise and archived SMART reads have identical dispositions", async () => {
  const { receipts, summary } = await sandbox();
  expect(summary.source).toBe("offline fixture");
  const archived = readFileSync(join(import.meta.dir, "../examples/smart-r4/decisions.jsonl"), "utf8");
  for (const packet of [
    incidentPacket(receipts, [summary.kid]),
    incidentPacket(archived, ["ed25519:e49fa7d3d7f7a895"]),
  ]) {
    expect(packet.calls.map(c => [c.tool, c.result, c.outcome?.chartStatus])).toEqual([
      ["fetchLabs", "returned", 200], ["fetchLabs", "withheld", 200],
      ["submitOrder", "blocked", undefined], ["submitOrder", "returned", 201],
    ]);
    expect(packet.calls[1]?.outcome?.reason).toBe("CONSENT_REVOKED");
    expect(packet.calls[2]?.reason).toBe("COVERAGE_STATE_DRIFT");
  }
}, 15000);
