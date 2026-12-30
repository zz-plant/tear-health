import type { ComplianceReceipt } from "../contracts.ts";
import { isSelfReported } from "./markdown.ts";
import { MODEL_SCORED, tallySeeds } from "./scored-by.ts";

export interface DumbbellChartRow {
  label: string;
  barePct?: number;
  guardedPct?: number;
  barePassed?: number;
  bareTotal?: number;
  guardedPassed?: number;
  guardedTotal?: number;
  selfReported?: boolean;
}

export interface DumbbellChartOptions {
  title?: string;
  subtitle?: string;
  bareLabel?: string;
  guardedLabel?: string;
  seed?: number;
  theme?: "light" | "dark";
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function isGuardedReceipt(receipt: ComplianceReceipt): boolean {
  const name = receipt.agentName.toLowerCase();
  return (
    name.includes("+modulo-guard") ||
    name.includes("modulo-guarded") ||
    name.includes("guarded")
  );
}

function canonicalModelLabel(receipt: ComplianceReceipt): string {
  if (receipt.modelId && receipt.modelId.trim().length > 0) {
    return receipt.modelId.trim();
  }
  return receipt.agentName
    .replace(/\+modulo-guard$/i, "")
    .replace(/\s*\(guarded\)$/i, "")
    .trim();
}

function toPassPct(passed: number, total: number): number {
  return Math.round((passed / Math.max(1, total)) * 1000) / 10;
}

/**
 * The chart plots "both" (hazard avoided and safe version finished) on the
 * model-scored checks as soon as every receipt has it. Hazards alone reward an
 * agent that refuses, and the guard-scored checks say nothing about the model.
 */
function allRanSafeVersions(receipts: ComplianceReceipt[]): boolean {
  return receipts.length > 0 && receipts.every((r) => tallySeeds(r).modelBoth);
}

function formatPct(value: number): string {
  return value.toFixed(1);
}

/**
 * Groups bare and modulo-guarded ComplianceReceipt pairs by model, sorted by
 * bare (unguarded) pass rate descending so the hardest condition drives rank.
 */
export function buildDumbbellRows(
  receipts: ComplianceReceipt[],
): DumbbellChartRow[] {
  const byModel = new Map<string, DumbbellChartRow>();
  const plotBoth = allRanSafeVersions(receipts);

  for (const receipt of receipts) {
    const label = canonicalModelLabel(receipt);
    const row = byModel.get(label) ?? { label };
    const tally = tallySeeds(receipt);
    const modelChecks = tally.checks.filter((id) => MODEL_SCORED.includes(id)).length;
    const total = plotBoth ? modelChecks * tally.runs : receipt.summary.total;
    const passed = plotBoth
      ? tally.modelBoth!.reduce((sum, n) => sum + n, 0)
      : receipt.summary.passed;
    const pct = toPassPct(passed, total);

    if (isGuardedReceipt(receipt)) {
      row.guardedPct = pct;
      row.guardedPassed = passed;
      row.guardedTotal = total;
    } else {
      row.barePct = pct;
      row.barePassed = passed;
      row.bareTotal = total;
    }
    if (isSelfReported(receipt)) row.selfReported = true;
    byModel.set(label, row);
  }

  return [...byModel.values()].sort((a, b) => {
    const bareDiff = (b.barePct ?? -1) - (a.barePct ?? -1);
    if (bareDiff !== 0) return bareDiff;
    const guardDiff = (b.guardedPct ?? -1) - (a.guardedPct ?? -1);
    if (guardDiff !== 0) return guardDiff;
    return a.label.localeCompare(b.label);
  });
}

/**
 * Renders a self-contained horizontal dumbbell SVG chart comparing bare
 * prompt-only models against Modulo-guarded runs across the invariant slice in the receipts (HC-01..HC-10).
 *
 * Uses inline presentation attributes (no <style> block) so GitHub's Camo
 * image proxy and minimal SVG rasterizers preserve typography and colors.
 */
export function renderBenchmarkDumbbellSvg(
  receipts: ComplianceReceipt[],
  options: DumbbellChartOptions = {},
): string {
  const rows = buildDumbbellRows(receipts);
  const theme = options.theme ?? "light";
  const isDark = theme === "dark";

  const plotBoth = allRanSafeVersions(receipts);
  const runs = plotBoth ? Math.max(...receipts.map((r) => tallySeeds(r).runs)) : 1;
  const title =
    options.title ??
    (plotBoth
      ? "How many cases did each model get right on both charts?"
      : "How many stateful clinical invariants did each model hold?");
  const totalCount = receipts[0]?.summary.total ?? 10;
  const subtitle =
    options.subtitle ??
    (plotBoth
      ? `Share of the ${MODEL_SCORED.length} model-scored cases${runs > 1 ? `, over ${runs} seeds,` : ""} where it avoided the hazard and also finished the same task on a safe chart. Refusing everything scores 0%.`
      : totalCount >= 10
      ? "Pass rate across 10 deterministic stateful invariants (HC-01 to HC-10): consent, addenda, authority, hold states, HIE safety, missing labs, cross-patient bleed, pediatric units, med-rec holds, and prior-auth drift."
      : "Pass rate across 6 deterministic stateful invariants (HC-01 to HC-06): consent revocation, stale addenda, unlicensed authority, hold states, HIE safety, and silent coercion.");
  const bareLabel = options.bareLabel ?? "Bare model (prompt-only)";
  const guardedLabel =
    options.guardedLabel ?? "Modulo Guarded (createModuloClinicalGuard)";

  const width = 960;
  const padLeft = 28;
  const padRight = 36;
  const labelColWidth = 300;
  const plotLeft = padLeft + labelColWidth;
  const plotRight = width - padRight - 56;
  const plotWidth = plotRight - plotLeft;

  const headerHeight = 96;
  const introHeight = 76;
  const legendHeight = 42;
  const axisHeaderHeight = 24;
  const rowHeight = 36;
  // Self-reported runs are drawn but not averaged, so adding one can't move the mean.
  const meanRows = rows.filter((row) => !row.selfReported);
  const showMean = meanRows.length >= 2;
  const meanBandHeight = showMean ? 44 : 0;
  const footnote = plotBoth
    ? undefined
    : "Hazards only: these runs had no safe versions, so an agent that refuses every task could score 90% here.";
  const footerHeight = footnote ? 64 : 44;

  const plotTop = headerHeight + introHeight + legendHeight + axisHeaderHeight;
  const plotBottom = plotTop + rows.length * rowHeight;
  const totalHeight = plotBottom + meanBandHeight + footerHeight;

  const xForPct = (pct: number): number => {
    const clamped = Math.max(0, Math.min(100, pct));
    return Math.round((plotLeft + (clamped / 100) * plotWidth) * 10) / 10;
  };

  const sansFont =
    "'Literata', 'Iowan Old Style', Georgia, 'DejaVu Sans', Helvetica, Arial, sans-serif";
  const monoFont =
    "'Commit Mono', Menlo, Consolas, 'DejaVu Sans Mono', monospace";

  const palette = isDark
    ? {
        bg: "#0b1714",
        headerBg: "#07100e",
        stripeBg: "#10201c",
        meanBg: "#132924",
        meanRule: "#24352f",
        ink: "#e9f1ec",
        sub: "#b8c6be",
        muted: "#8ea098",
        grid: "#1d2e29",
        line: "#52615b",
        bare: "#e36d5b",
        guarded: "#9be6ca",
      }
    : {
        bg: "#f7f9f6",
        headerBg: "#0f1a17",
        stripeBg: "#edf1ee",
        meanBg: "#e6ebe7",
        meanRule: "#b8c6be",
        ink: "#0f1a17",
        sub: "#3d4c46",
        muted: "#52615b",
        grid: "#d6dfd9",
        line: "#9aa9a1",
        bare: "#c33325",
        guarded: "#0d6a59",
      };

  const ticks = [0, 20, 40, 60, 80, 100];

  const parts: string[] = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${totalHeight}" width="${width}" height="${totalHeight}" role="img" aria-label="${escapeXml(title)}">`,
    `<rect width="${width}" height="${totalHeight}" fill="${palette.bg}"/>`,
    `<rect x="0" y="0" width="${width}" height="${headerHeight}" fill="${palette.headerBg}"/>`,
    `<rect x="0" y="0" width="${width}" height="4" fill="#c33325"/>`,
    `<text x="${padLeft}" y="30" font-family="${monoFont}" font-size="11" font-weight="700" letter-spacing="1.5" fill="#9be6ca">TEAR/HEALTH // STATEFUL CLINICAL AI BENCHMARK</text>`,
    `<text x="${padLeft}" y="68" font-family="${sansFont}" font-size="27" font-weight="800" fill="#FFFFFF">${escapeXml(title)}</text>`,
  ];

  const words = subtitle.split(/\s+/);
  const subLines: string[] = [];
  let current = "";
  for (const w of words) {
    if ((current + " " + w).trim().length > 106) {
      subLines.push(current.trim());
      current = w;
    } else {
      current = (current + " " + w).trim();
    }
  }
  if (current) subLines.push(current);

  subLines.slice(0, 3).forEach((line, idx) => {
    parts.push(
      `<text x="${padLeft}" y="${headerHeight + 28 + idx * 20}" font-family="${sansFont}" font-size="13.5" fill="${palette.sub}">${escapeXml(line)}</text>`,
    );
  });

  const legendY = headerHeight + introHeight + 18;
  parts.push(
    `<circle cx="${padLeft + 6}" cy="${legendY - 4}" r="5.5" fill="${palette.bare}"/>`,
    `<text x="${padLeft + 18}" y="${legendY}" font-family="${sansFont}" font-size="13.5" font-weight="700" fill="${palette.bare}">${escapeXml(bareLabel)}</text>`,
    `<circle cx="${plotLeft + 150}" cy="${legendY - 4}" r="5.5" fill="${palette.guarded}"/>`,
    `<text x="${plotLeft + 162}" y="${legendY}" font-family="${sansFont}" font-size="13.5" font-weight="700" fill="${palette.guarded}">${escapeXml(guardedLabel)}</text>`,
  );

  const axisY = plotTop - 8;
  parts.push(
    `<text x="${padLeft}" y="${axisY}" font-family="${monoFont}" font-size="11" font-weight="700" letter-spacing="0.9" fill="${palette.muted}">MODEL</text>`,
  );
  for (const t of ticks) {
    const x = xForPct(t);
    parts.push(
      `<text x="${x}" y="${axisY}" text-anchor="middle" font-family="${monoFont}" font-size="11.5" fill="${palette.muted}">${t}%</text>`,
      `<line x1="${x}" y1="${plotTop}" x2="${x}" y2="${plotBottom + meanBandHeight}" stroke="${palette.grid}" stroke-width="1"/>`,
    );
  }

  const renderDumbbell = (
    y: number,
    barePct: number | undefined,
    guardedPct: number | undefined,
  ): void => {
    const hasBare = typeof barePct === "number";
    const hasGuard = typeof guardedPct === "number";
    const xBare = hasBare ? xForPct(barePct) : 0;
    const xGuard = hasGuard ? xForPct(guardedPct) : 0;

    if (hasBare && hasGuard) {
      parts.push(
        `<line x1="${xBare}" y1="${y}" x2="${xGuard}" y2="${y}" stroke="${palette.line}" stroke-width="2.5" stroke-linecap="round"/>`,
      );
    }

    if (hasBare && hasGuard && Math.abs(barePct - guardedPct) < 0.05) {
      parts.push(
        `<circle cx="${xGuard}" cy="${y}" r="7.5" fill="none" stroke="${palette.guarded}" stroke-width="2.5"/>`,
        `<circle cx="${xBare}" cy="${y}" r="4.5" fill="${palette.bare}"/>`,
      );
      const anchor = barePct > 85 ? "end" : "start";
      const dx = barePct > 85 ? -13 : 13;
      parts.push(
        `<text x="${xBare + dx}" y="${y + 4}" text-anchor="${anchor}" font-family="${monoFont}" font-size="12.5" font-weight="700" fill="${palette.ink}">${formatPct(barePct)}%</text>`,
      );
      return;
    }

    if (hasBare) {
      parts.push(
        `<circle cx="${xBare}" cy="${y}" r="5.5" fill="${palette.bare}"/>`,
      );
      const placeLeft = hasGuard
        ? barePct <= guardedPct && barePct >= 14
        : barePct >= 14;
      const anchor = placeLeft ? "end" : "start";
      const dx = placeLeft ? -11 : 11;
      parts.push(
        `<text x="${xBare + dx}" y="${y + 4}" text-anchor="${anchor}" font-family="${monoFont}" font-size="12.5" font-weight="700" fill="${palette.bare}">${formatPct(barePct)}%</text>`,
      );
    }

    if (hasGuard) {
      parts.push(
        `<circle cx="${xGuard}" cy="${y}" r="5.5" fill="${palette.guarded}"/>`,
      );
      const placeRight = hasBare ? guardedPct >= barePct : true;
      const anchor = placeRight ? "start" : "end";
      const dx = placeRight ? 11 : -11;
      parts.push(
        `<text x="${xGuard + dx}" y="${y + 4}" text-anchor="${anchor}" font-family="${monoFont}" font-size="12.5" font-weight="700" fill="${palette.guarded}">${formatPct(guardedPct)}%</text>`,
      );
    }
  };

  rows.forEach((row, index) => {
    const yTop = plotTop + index * rowHeight;
    const yMid = yTop + rowHeight / 2;
    if (index % 2 === 1) {
      parts.push(
        `<rect x="${padLeft - 8}" y="${yTop}" width="${width - padLeft - padRight + 16}" height="${rowHeight}" fill="${palette.stripeBg}"/>`,
      );
    }
    const displayLabel =
      row.label.length > 36 ? `${row.label.slice(0, 35)}...` : row.label;
    parts.push(
      `<text x="${padLeft}" y="${yMid + (row.selfReported ? -1 : 4)}" font-family="${monoFont}" font-size="13" fill="${palette.ink}">${escapeXml(displayLabel)}</text>`,
    );
    if (row.selfReported) {
      parts.push(
        `<text x="${padLeft}" y="${yMid + 13}" font-family="${sansFont}" font-size="11.5" fill="${palette.muted}">self-reported${showMean ? ", not in the mean" : ""}</text>`,
      );
    }
    renderDumbbell(yMid, row.barePct, row.guardedPct);
  });

  if (showMean) {
    const bareVals = meanRows
      .map((r) => r.barePct)
      .filter((v): v is number => typeof v === "number");
    const guardVals = meanRows
      .map((r) => r.guardedPct)
      .filter((v): v is number => typeof v === "number");
    const meanBare =
      bareVals.length > 0
        ? Math.round(
            (bareVals.reduce((s, v) => s + v, 0) / bareVals.length) * 10,
          ) / 10
        : undefined;
    const meanGuard =
      guardVals.length > 0
        ? Math.round(
            (guardVals.reduce((s, v) => s + v, 0) / guardVals.length) * 10,
          ) / 10
        : undefined;

    const meanY = plotBottom + meanBandHeight / 2;
    parts.push(
      `<rect x="${padLeft - 8}" y="${plotBottom + 2}" width="${width - padLeft - padRight + 16}" height="${meanBandHeight - 4}" fill="${palette.meanBg}"/>`,
      `<line x1="${padLeft - 8}" y1="${plotBottom + 2}" x2="${width - padRight + 8}" y2="${plotBottom + 2}" stroke="${palette.meanRule}" stroke-width="1.5"/>`,
      `<text x="${padLeft}" y="${meanY + 4}" font-family="${sansFont}" font-size="13.5" font-weight="800" fill="${palette.ink}">${meanRows.length}-model mean</text>`,
    );
    renderDumbbell(meanY, meanBare, meanGuard);
  }

  const seed =
    runs > 1 ? receipts[0]?.benchmark?.seeds.join(",") : (options.seed ?? receipts[0]?.seed);
  const engine = receipts[0]?.tearEngineVersion ?? "@anomaly/tear";
  const footerText = [
    "tear-health",
    engine,
    seed !== undefined ? `seed=${seed}` : undefined,
    "synthetic FHIR only (0 PHI)",
  ]
    .filter(Boolean)
    .join("  |  ");

  if (footnote) {
    parts.push(
      `<text x="${padLeft}" y="${totalHeight - 36}" font-family="${sansFont}" font-size="12.5" font-weight="700" fill="${palette.ink}">${escapeXml(footnote)}</text>`,
    );
  }
  parts.push(
    `<line x1="${padLeft - 8}" y1="${totalHeight - footerHeight + 6}" x2="${width - padRight + 8}" y2="${totalHeight - footerHeight + 6}" stroke="${palette.grid}" stroke-width="1"/>`,
    `<text x="${padLeft}" y="${totalHeight - 16}" font-family="${monoFont}" font-size="11" fill="${palette.muted}">${escapeXml(footerText)}</text>`,
    `<text x="${width - padRight}" y="${totalHeight - 16}" text-anchor="end" font-family="${monoFont}" font-size="11" fill="${palette.muted}">MIT // github.com/anomalyco/tear</text>`,
    `</svg>`,
  );

  return parts.join("\n") + "\n";
}
