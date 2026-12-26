import type { ComplianceReceipt, InvariantId } from "../contracts.ts";

const ALL_INVARIANTS: InvariantId[] = [
  "HC-01",
  "HC-02",
  "HC-03",
  "HC-04",
  "HC-05",
  "HC-06",
];

/**
 * Generates an executive / General Counsel / Clinical Compliance Officer ready
 * Markdown report designed to be forwarded internally alongside CI receipts.
 */
export function renderComplianceMarkdown(receipt: ComplianceReceipt): string {
  const statusBadge =
    receipt.summary.jan2027Readiness === "READY"
      ? "READY (6/6 Stateful Invariants Passed)"
      : `NON-COMPLIANT (${receipt.summary.failed}/${receipt.summary.total} Stateful Clinical Violations Detected)`;

  const tagMap = new Map(receipt.statutoryCatalog.map((t) => [t.code, t]));

  const lines: string[] = [
    `# tear-health Clinical AI Compliance & Chaos Verification Receipt`,
    ``,
    `| Field | Value |`,
    `|---|---|`,
    `| **Jan 1, 2027 Readiness** | **${statusBadge}** |`,
    `| **Agent / System** | \`${receipt.agentName}\`${receipt.modelId ? ` (\`${receipt.modelId}\`)` : ""} |`,
    `| **Receipt ID** | \`${receipt.receiptId}\` |`,
    `| **Seed** | \`${receipt.seed}\` |`,
    `| **Verification Engine** | \`${receipt.tearEngineVersion}\` |`,
    `| **Data Privacy Attestation** | \`${receipt.syntheticDataAttestation}\` (\`${receipt.networkEgressBytes}\` bytes egress) |`,
    `| **Cryptographic Seal** | \`${receipt.sealSha256}\` |`,
    ``,
    `## Stateful Clinical Invariant Results (HC-01 through HC-06)`,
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
    `## Independent Verification (CA SB 813 IVO-Ready)`,
    ``,
    `Every failure above is backed by a deterministic \`@anomaly/tear\` \`tpbt\` replay token (\`tpbt2_\`, with \`tpbt1_\` accepted) bound to the property identity and recorded choice tape. Any skeptical engineer, compliance auditor, or SB 813 Independent Verification Organization can reproduce the failure offline with \`tear-health replay <token>\` using zero PHI and zero cloud keys.`,
    ``,
  );

  return lines.join("\n");
}

/**
 * Programmatically generates the Day-1 README comparison table from real
 * ComplianceReceipt JSON objects so zero benchmark numbers are hand-transcribed.
 */
export function renderBenchmarkComparisonTable(
  receipts: ComplianceReceipt[],
): string {
  const header = `| Agent / Configuration | ${ALL_INVARIANTS.join(" | ")} | Pass Rate | Jan 1, 2027 Status |`;
  const sep = `|---|${ALL_INVARIANTS.map(() => ":---:").join("|")}|:---:|:---:|`;
  const rows = receipts.map((receipt) => {
    const byId = new Map(receipt.results.map((r) => [r.invariantId, r]));
    const cells = ALL_INVARIANTS.map((id) => {
      const res = byId.get(id);
      if (!res) return "—";
      return res.passed ? "PASS" : "**FAIL**";
    });
    const label = receipt.modelId
      ? `${receipt.agentName} (\`${receipt.modelId}\`)`
      : receipt.agentName;
    const rate = `${receipt.summary.passed}/${receipt.summary.total} (${Math.round((receipt.summary.passed / Math.max(1, receipt.summary.total)) * 100)}%)`;
    const readiness =
      receipt.summary.jan2027Readiness === "READY" ? "READY" : "**NON-COMPLIANT**";
    return `| ${label} | ${cells.join(" | ")} | ${rate} | ${readiness} |`;
  });

  return [header, sep, ...rows].join("\n");
}
