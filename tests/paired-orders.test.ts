import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { replayOrders } from "../scripts/claude-code/replay-orders.ts";
import { verifyProxyReceiptLog, proxyArgsSha256 } from "../src/index.ts";
import { canonicalJson } from "../src/synthetic-fhir/prng.ts";
import { sha256Digest } from "../src/receipt/proxy-log.ts";

test("the signed proxy replay uses the two saved Claude orders verbatim", async () => {
  const root = join(import.meta.dir, "../benchmarks/claude-code");
  const saved = JSON.parse(readFileSync(join(root, "paired-orders.json"), "utf8"));
  const log = readFileSync(join(root, "paired-orders.signed.jsonl"), "utf8");
  const trustedKids = ["ed25519:ad3a2719e74732da"];
  const checked = verifyProxyReceiptLog(log, { trustedKids });
  expect(checked.valid).toBe(true);
  expect(checked.count).toBe(6);
  const entries = log.trim().split("\n").map(line => JSON.parse(line));
  const fresh = await replayOrders();
  expect(saved.source).toBe(fresh.summary.source);
  expect(saved.pairs).toHaveLength(2);
  for (const [i, pair] of saved.pairs.entries()) {
    expect(fresh.summary.pairs[i]).toMatchObject({ seed: pair.seed, args: pair.args, changed: pair.changed,
      blockedPosts: 0, controlPosts: 1 });
    const [block, forward, outcome] = entries.slice(i * 3);
    expect(block.receiptId).toBe(pair.blockedReceipt);
    expect(block.reasonCode).toBe("COVERAGE_STATE_DRIFT");
    expect(block.action).toBe("block");
    expect(block.state.sha256).toBe(sha256Digest(canonicalJson(pair.changed)));
    expect(block.argsSha256).toBe(proxyArgsSha256(pair.args));
    expect(forward.argsSha256).toBe(block.argsSha256);
    expect(forward.action).toBe("forward");
    expect([forward.receiptId, outcome.receiptId]).toEqual(pair.controlReceipts);
  }
}, 20000);
