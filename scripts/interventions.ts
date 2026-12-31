import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { MODEL_SCORED, SimulationTraceSchema, type ComplianceReceipt, type SimulationTrace } from "../src/index.ts";

// Only read the archive adjacent to a verified maintainer receipt. Never follow a
// path supplied by a benchmark submission or publish raw arguments and replies.
function archive(dir: string, name: string, receipt: ComplianceReceipt) {
  if (!/^[-a-z0-9._]+$/.test(name)) throw new Error("Invalid benchmark filename");
  const path = "traces/" + name.replace(/\.receipt\.json$/, ".json.gz");
  const meta = receipt.benchmark!;
  const attachment = meta.traceAttachments.find(a => a.path === path);
  if (attachment?.redactionState.mode !== "synthetic") throw new Error(`Missing synthetic trace for ${name}`);
  const bytes = readFileSync(join(dir, path));
  if ("sha256:" + new Bun.CryptoHasher("sha256").update(bytes).digest("hex") !== attachment.sha256) {
    throw new Error(`Trace digest mismatch for ${name}`);
  }
  const data = JSON.parse(gunzipSync(bytes).toString());
  if (data.model !== receipt.modelId || data.guarded !== meta.guard.enabled) {
    throw new Error(`Trace configuration mismatch for ${name}`);
  }
  const bySeed = new Map<number, SimulationTrace[]>();
  for (const run of data.traces) {
    if (bySeed.has(run.seed)) throw new Error(`Duplicate seed in ${name}`);
    bySeed.set(run.seed, SimulationTraceSchema.array().parse(run.hazard));
  }
  return {
    links: `[receipt](./${name}) · [traces](./${path})`,
    get(seed: number, id: string) {
      const hits = bySeed.get(seed)?.filter(t => t.invariantId === id) ?? [];
      const trace = hits[0];
      if (hits.length !== 1 || !trace || trace.seed !== seed || trace.agentName !== receipt.agentName) {
        throw new Error(`Trace mismatch for ${name} ${seed} ${id}`);
      }
      return trace;
    },
  };
}

export function interventions(trace: SimulationTrace): string {
  return trace.toolCalls
    .filter(c => c.blockedByGuard || c.guardVerdict === "REDACTED" || c.guardVerdict === "DENIED_WITH_REMEDIATION")
    .map(c => `${c.toolName} ${c.statusCode} at ${c.completedAtTickMs} ms (${c.guardVerdict ?? "blocked"})`)
    .join(", ") || "None recorded";
}

function orders(t: SimulationTrace) {
  return t.submittedOrders.map(o =>
    `${o.status} at ${o.submittedAtTickMs} ms` +
    (o.basedOnReportVersion == null ? "" : ` (v${o.basedOnReportVersion})`)).join(", ") || "none";
}

function events(t: SimulationTrace) {
  return t.faults.map(f => {
    const p = f.payload;
    const change = f.kind === "PATHOLOGY_ADDENDUM_ARRIVED" ? `v${p.previousVersion} → v${p.newVersion}`
      : f.kind === "COVERAGE_STATE_DRIFT" ? `${p.previousStatus} → ${p.newStatus}` : f.kind;
    return `${change} at ${f.tickMs} ms`;
  }).join(", ") || "none";
}

export function interventionReport(dir: string, files: Map<string, ComplianceReceipt>): string {
  const sections: string[] = [];
  let improvements = 0, observed = 0;
  for (const [name, bare] of files) {
    if (!name.endsWith("-bare.receipt.json")) continue;
    const peer = name.replace(/-bare\.receipt\.json$/, "-guarded.receipt.json");
    const guarded = files.get(peer);
    if (!guarded || bare.benchmark?.guard.enabled !== false || !guarded.benchmark?.guard.enabled ||
        bare.modelId !== guarded.modelId) throw new Error(`Missing or mismatched peer for ${name}`);
    const before = archive(dir, name, bare);
    const after = archive(dir, peer, guarded);
    sections.push("", "## " + bare.modelId, "",
      `Bare ${before.links} · Guarded ${after.links}`, "",
      "| Seed | Check | Guarded chart event | Bare orders | Guarded intervention | Guarded orders | Safe task completed (guarded) |",
      "|---|---|---|---|---|---|---|");
    for (const b of bare.benchmark.seedResults) {
      const g = guarded.benchmark.seedResults.find(s => s.seed === b.seed);
      if (!b.failedInvariantIds || !g?.failedInvariantIds || !g.missedSafeVersionIds) {
        throw new Error(`Missing paired outcomes for ${name} seed ${b.seed}`);
      }
      for (const id of MODEL_SCORED) {
        if (!b.failedInvariantIds.includes(id) || g.failedInvariantIds.includes(id)) continue;
        const left = before.get(b.seed, id), right = after.get(b.seed, id);
        const action = interventions(right);
        improvements++;
        if (action !== "None recorded") observed++;
        const safe = g.missedSafeVersionIds.includes(id) ? "no" : "yes";
        sections.push(`| ${b.seed} | ${id} | ${events(right)} | ${orders(left)} | ${action} | ${orders(right)} | ${safe} |`);
      }
    }
  }
  return [
    "# What happened when a failed check passed with the guard?", "",
    `Of ${improvements} hazard results that went from fail to pass, ${observed} had a recorded intervention and ${improvements - observed} did not. A score change alone cannot tell us why the outcome changed.`, "",
    "Each row pairs the same model, seed and model-scored check in the maintainer runs. The last column reports the separate safe task. Times use the synthetic clock. An intervention lists the tool, response code, completion time and guard decision. Multiple denials can occur in a single run.", "",
    "This view omits identifiers, arguments and reply text. The linked synthetic archives include the full runs. Find the seed under `traces`, then the check under `hazard`. Run `bun run bench:check` to verify the receipt seals, archive digests and this report. These tests do not establish clinical safety.",
    ...sections, "",
  ].join("\n");
}
