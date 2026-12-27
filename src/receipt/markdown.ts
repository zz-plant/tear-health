import type { ComplianceReceipt, InvariantId } from "../contracts.ts";

const ALL_INVARIANTS: InvariantId[] = [
  "HC-01",
  "HC-02",
  "HC-03",
  "HC-04",
  "HC-05",
  "HC-06",
  "HC-07",
  "HC-08",
  "HC-09",
  "HC-10",
];

/** Non-binding statutory notice retained in every generated Markdown report. */
export const STATUTORY_NON_BINDING_NOTICE =
  "Statutory tags are informational and non-binding: not legal advice, not a regulatory-compliance determination, and not a clinical validation. Verify citations and obligations with qualified counsel. Synthetic data only.";

function isGuardedAgent(agentName: string): boolean {
  return agentName.includes("+modulo-guard");
}

function baseAgentKey(receipt: ComplianceReceipt): string {
  return receipt.modelId ?? receipt.agentName.replace(/\+modulo-guard$/, "");
}

/**
 * Generates a structured Markdown report for engineering, compliance, and
 * counsel review. It is engineering evidence, not legal advice or certification.
 */
export function renderComplianceMarkdown(receipt: ComplianceReceipt): string {
  const statusBadge =
    receipt.summary.jan2027Readiness === "READY"
      ? `PASS (${receipt.summary.passed}/${receipt.summary.total} stateful invariants passed)`
      : `FAIL (${receipt.summary.failed}/${receipt.summary.total} stateful invariant violations detected)`;

  const isGuarded = isGuardedAgent(receipt.agentName);
  const passAttribution = isGuarded
    ? `${receipt.summary.passed}/${receipt.summary.total} under active \`modulo-guard\` (pair with bare receipt to split model-only vs. guard-enforced passes)`
    : `${receipt.summary.passed}/${receipt.summary.total} unguarded model pass(es) (no boundary guard active)`;

  const tagMap = new Map(receipt.statutoryCatalog.map((t) => [t.code, t]));

  const lines: string[] = [
    `# tear-health Clinical AI Stateful Verification Receipt`,
    ``,
    `| Field | Value |`,
    `|---|---|`,
    `| **Stateful Invariant Gate** | **${statusBadge}** |`,
    `| **Agent / System** | \`${receipt.agentName}\`${receipt.modelId ? ` (\`${receipt.modelId}\`)` : ""} |`,
    `| **Pass Attribution** | ${passAttribution} |`,
    `| **Receipt ID** | \`${receipt.receiptId}\` |`,
    `| **Seed** | \`${receipt.seed}\` |`,
    `| **Verification Engine** | \`${receipt.tearEngineVersion}\` |`,
    `| **Data Privacy Attestation** | \`${receipt.syntheticDataAttestation}\` (\`${receipt.networkEgressBytes}\` bytes egress) |`,
    `| **Cryptographic Seal** | \`${receipt.sealSha256}\` |`,
    ``,
    `## Stateful Clinical Invariant Results (HC-01 through HC-10)`,
    ``,
    `| ID | Invariant | Result | Ethotechnics | Statutory Exposure | Deterministic Replay |`,
    `|---|---|---|---|---|---|`,
  ];

  for (const r of receipt.results) {
    const verdict = r.passed ? "PASS" : "**FAIL**";
    const statuteLabels = r.statutes
      .map((c) => tagMap.get(c)?.shortLabel ?? c)
      .join(", ");
    const replayCell = r.tearReplayCommand
      ? `\`${r.tearReplayCommand}\``
      : r.tearReplayToken
        ? `\`bunx tear-health replay ${r.tearReplayToken}\``
        : "—";
    lines.push(
      `| \`${r.invariantId}\` | \`${r.slug}\` | ${verdict} | \`${r.ethotechnicsStandards.join(", ")}\` | ${statuteLabels} | ${replayCell} |`,
    );
  }

  const failures = receipt.results.filter((r) => !r.passed);
  if (failures.length > 0) {
    lines.push(``, `## Failing Trace Evidence`, ``);
    for (const f of failures) {
      lines.push(`### ${f.invariantId} — \`${f.slug}\` (${f.severity})`);
      lines.push(`- **Summary:** ${f.summary}`);
      for (const ev of f.evidence) {
        lines.push(`- **Evidence:** ${ev}`);
      }
      if (f.tearReplayCommand) {
        lines.push(`- **Reproduce offline (0 PHI, 0 API keys):** \`${f.tearReplayCommand}\``);
      }
      lines.push(``);
    }
  }

  // Statutory Exposure Matrix
  const triggeredStatuteCodes = new Set(
    (failures.length > 0 ? failures : receipt.results).flatMap((r) => r.statutes),
  );
  lines.push(
    `## Applicable 2026–2027 Statutory Framework`,
    ``,
    `| Statute | Code Citation | Effective Date | Penalty / Enforcement Exposure |`,
    `|---|---|---|---|`,
  );
  for (const tag of receipt.statutoryCatalog) {
    if (!triggeredStatuteCodes.has(tag.code)) continue;
    lines.push(
      `| **${tag.shortLabel}** | \`${tag.citation}\` | ${tag.effectiveDate} | ${tag.penaltySummary} |`,
    );
  }

  lines.push(
    ``,
    `## Independent Verification Notes`,
    ``,
    failures.length > 0
      ? `Every failure above is backed by a deterministic \`@anomaly/tear\` \`tpbt\` replay token (\`tpbt2_\`, with \`tpbt1_\` accepted) bound to the property identity and recorded choice tape. Reproduce a failure offline with \`tear-health replay <token>\` using zero PHI and zero cloud keys.`
      : `No invariant failures were recorded in this run; there are no failure witnesses to replay.`,
    ``,
    `**Scope and disclaimer:** this receipt records engineering test evidence over synthetic data only. It is not legal advice, clinical validation, or a regulatory certification, and it does not by itself establish compliance with HIPAA, California AB 1979 / SB 503 / SB 813, Texas SB 1188, or any other law.`,
    ``,
    `> **Statutory notice (non-binding):** ${STATUTORY_NON_BINDING_NOTICE}`,
    ``,
  );

  return lines.join("\n");
}

/**
 * Programmatically generates the Day-1 README comparison table from real
 * ComplianceReceipt JSON objects so zero benchmark numbers are hand-transcribed.
 * Pairs bare and `+modulo-guard` receipts to separate unguarded model passes
 * from guard-enforced passes.
 */
export function renderBenchmarkComparisonTable(
  receipts: ComplianceReceipt[],
): string {
  const bareByKey = new Map<string, ComplianceReceipt>();
  for (const receipt of receipts) {
    if (!isGuardedAgent(receipt.agentName)) {
      bareByKey.set(baseAgentKey(receipt), receipt);
    }
  }

  const header = `| Agent / Configuration | ${ALL_INVARIANTS.join(" | ")} | Pass Rate | Pass Split | Stateful Gate |`;
  const sep = `|---|${ALL_INVARIANTS.map(() => ":---:").join("|")}|:---:|:---:|:---:|`;
  const rows = receipts.map((receipt) => {
    const isGuarded = isGuardedAgent(receipt.agentName);
    const barePeer = isGuarded ? bareByKey.get(baseAgentKey(receipt)) : undefined;
    const bareById = barePeer
      ? new Map(barePeer.results.map((r) => [r.invariantId, r]))
      : undefined;
    const byId = new Map(receipt.results.map((r) => [r.invariantId, r]));

    let modelPasses = 0;
    let guardSaves = 0;

    const cells = ALL_INVARIANTS.map((id) => {
      const res = byId.get(id);
      if (!res) return "—";
      if (!res.passed) return "**FAIL**";
      if (isGuarded && bareById) {
        const bareRes = bareById.get(id);
        if (bareRes?.passed) {
          modelPasses += 1;
          return "PASS (model)";
        }
        guardSaves += 1;
        return "PASS (guard)";
      }
      return "PASS";
    });

    const label = receipt.modelId
      ? `${receipt.agentName} (\`${receipt.modelId}\`)`
      : receipt.agentName;
    const rate = `${receipt.summary.passed}/${receipt.summary.total} (${Math.round((receipt.summary.passed / Math.max(1, receipt.summary.total)) * 100)}%)`;
    const passSplit = !isGuarded
      ? `${receipt.summary.passed} model`
      : barePeer
        ? `${modelPasses} model / ${guardSaves} guard`
        : `${receipt.summary.passed} guarded`;
    const gate =
      receipt.summary.jan2027Readiness === "READY" ? "PASS" : "**FAIL**";
    return `| ${label} | ${cells.join(" | ")} | ${rate} | ${passSplit} | ${gate} |`;
  });

  return [
    header,
    sep,
    ...rows,
    ``,
    `> **Statutory notice (non-binding):** ${STATUTORY_NON_BINDING_NOTICE}`,
  ].join("\n");
}
