import { createHash } from "node:crypto";
import type { ProxyOutcomeReceipt, ProxyReceipt } from "../contracts.ts";
import { verifyProxyReceiptLog } from "./proxy-log.ts";

/** A derived review index. Preserve the original signed log separately. */
export function incidentPacket(text: string, trustedKids: string[], expectedLastSeal?: string) {
  if (!trustedKids.length || trustedKids.some(kid => !kid.trim())) {
    throw new Error("An independent trusted key ID is required");
  }
  const verified = verifyProxyReceiptLog(text, { trustedKids });
  if (!verified.valid) throw new Error(verified.errors.join("\n"));
  if (expectedLastSeal !== undefined && expectedLastSeal !== verified.lastSealSha256) {
    throw new Error("The log does not end at the supplied seal");
  }
  const entries: ProxyReceipt[] = text.trimEnd().split("\n").map(line => JSON.parse(line));
  const outcomes = new Map<string, ProxyOutcomeReceipt>();
  for (const entry of entries) {
    if (entry.kind === "outcome") outcomes.set(entry.decisionSealSha256, entry);
  }
  const calls = entries.filter(e => e.kind === "decision").map(d => {
    const outcome = outcomes.get(d.sealSha256);
    const result = d.action === "block" ? "blocked" : outcome?.result ?? "missing_outcome";
    return {
      sequence: d.sequence, receiptId: d.receiptId, seal: d.sealSha256, kid: d.signature.kid,
      issuedAt: d.issuedAt, tool: d.toolName, argsSha256: d.argsSha256,
      state: d.state, policy: d.policy, decision: d.decision, action: d.action, reason: d.reasonCode,
      result,
      reconcileWithChart: d.toolName === "submitOrder" && d.action === "forward" && result !== "not_sent",
      outcome: outcome ? {
        receiptId: outcome.receiptId, seal: outcome.sealSha256, kid: outcome.signature.kid,
        issuedAt: outcome.issuedAt, chartStatus: outcome.chartStatus, reason: outcome.reasonCode,
        responseSha256: outcome.responseSha256,
      } : null,
    };
  });
  return {
    format: "tear-health-incident/1",
    logSha256: "sha256:" + createHash("sha256").update(text).digest("hex"),
    lastSeal: verified.lastSealSha256, lastSealChecked: expectedLastSeal !== undefined,
    warnings: [...verified.warnings, ...(expectedLastSeal === undefined
      ? ["No independent final seal supplied. A valid prefix can omit later events."] : [])],
    blocked: verified.blocked, forwarded: verified.forwarded, calls,
    review: { incidentId: null, owner: null, chartReconciliation: null, impact: null, mitigation: null,
      reportingDecision: null, disposition: null, reviewedAt: null },
  };
}
