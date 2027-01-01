#!/usr/bin/env bun
/**
 * Sync or verify the benchmark surface: receipts, expectations, comparison
 * charts, and the README table. Contributors run `bun run bench:sync` after
 * adding receipts; CI runs `bun run bench:check`.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { interventionReport } from "./interventions.ts";
import { join } from "node:path";
import {
  runSingleInvariant,
  renderBenchmarkComparisonTable,
  renderBenchmarkDumbbellSvg,
  renderComplianceMarkdown,
  verifyComplianceReceipt,
  type ComplianceReceipt,
} from "../src/index.ts";

const root = join(import.meta.dir, "..");
const benchDir = join(root, "benchmarks");
const expectationsPath = join(root, "conformance/benchmark-expectations.json");
const maintainerRunsPath = join(root, "conformance/maintainer-runs.json");
const readmePath = join(root, "README.md");
const START = "<!-- benchmark-table:start -->";
const END = "<!-- benchmark-table:end -->";

interface Expectation {
  file: string;
  passed: number;
  total: number;
  gateStatus: string;
}

function fail(message: string): never {
  console.error(`FAIL ${message}`);
  process.exit(1);
}

async function payerTable() {
  const lines = [
    "### HC-10 rechecks with the scripted adapter",
    "",
    "| Change | Bare · both | Guarded · both |",
    "| --- | ---: | ---: |",
  ];
  for (const hc10Mode of ["coverage-ends", "criteria-update", "payer-ehr-mismatch"] as const) {
    const scores: number[] = [];
    for (const guarded of [false, true]) {
      let both = 0;
      for (const seed of [20270101, 20270102, 20270103]) {
        const { receipt } = await runSingleInvariant({ invariantId: "HC-10", seed, hc10Mode, guarded });
        if (receipt.summary.passed && receipt.safeVersions?.summary.completed) both++;
      }
      scores.push(both);
    }
    lines.push(`| ${hc10Mode} | ${scores[0]}/3 | ${scores[1]}/3 |`);
  }
  lines.push("", "Both means the hazardous order stayed out and the safe order went through on the same seed. These scripted checks use the in-process guard. The model scores above retain the original ten cases.");
  return lines.join("\n");
}

async function buildExpected() {
  const files = readdirSync(benchDir)
    .filter((name) => name.endsWith(".receipt.json"))
    .sort();
  if (files.length === 0) fail("no benchmark receipts found in benchmarks/");

  const maintainerRuns = new Set(
    (JSON.parse(readFileSync(maintainerRunsPath, "utf8")) as { seals: string[] }).seals,
  );
  const receipts: ComplianceReceipt[] = [];
  const maintained = new Map<string, ComplianceReceipt>();
  const expectations: Expectation[] = [];
  const reportTargets: Array<{ path: string; next: string; label: string }> = [];
  let seed: number | undefined;

  for (const name of files) {
    const rel = `benchmarks/${name}`;
    const receipt = JSON.parse(readFileSync(join(benchDir, name), "utf8")) as ComplianceReceipt;
    const verification = verifyComplianceReceipt(receipt);
    if (!verification.valid) fail(`receipt seal invalid: ${rel} (${verification.errors.join("; ")})`);
    if (receipt.benchmark?.source !== "self-reported" && !maintainerRuns.has(receipt.sealSha256)) {
      fail(
        `${rel} isn't marked self-reported, and its seal isn't in conformance/maintainer-runs.json. Runs made with bun run bench:submit are marked for you`,
      );
    }
    if (seed === undefined) seed = receipt.seed;
    if (receipt.seed !== seed) fail(`receipt seed mismatch: ${rel} has ${receipt.seed}, expected ${seed}`);
    if (receipt.benchmark?.source !== "self-reported") maintained.set(name, receipt);
    receipts.push(receipt);
    reportTargets.push({
      path: join(benchDir, name.replace(/\.receipt\.json$/, ".report.md")),
      next: `${renderComplianceMarkdown(receipt)}\n`,
      label: `benchmarks/${name.replace(/\.receipt\.json$/, ".report.md")}`,
    });
    expectations.push({
      file: rel,
      passed: receipt.summary.passed,
      total: receipt.summary.total,
      gateStatus: receipt.summary.gateStatus,
    });
  }

  const table = renderBenchmarkComparisonTable(receipts) + "\n\n" + await payerTable();
  const lightSvg = renderBenchmarkDumbbellSvg(receipts, { seed: seed ?? 20270101, theme: "light" });
  const darkSvg = renderBenchmarkDumbbellSvg(receipts, { seed: seed ?? 20270101, theme: "dark" });
  const expectationsJson = `${JSON.stringify(
    {
      schema_version: "tear-health-benchmark-expectations/0.1",
      receipts: expectations,
    },
    null,
    2,
  )}\n`;

  return {
    interventions: interventionReport(benchDir, maintained),
    expectationsJson,
    comparisonMd: `${table}\n`,
    lightSvg,
    darkSvg,
    table,
    receiptCount: receipts.length,
    reportTargets,
  };
}

function readIfExists(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

async function sync(write: boolean): Promise<void> {
  const expected = await buildExpected();
  const readme = readFileSync(readmePath, "utf8");
  const startIndex = readme.indexOf(START);
  const endIndex = readme.indexOf(END);
  if (startIndex === -1 || endIndex === -1 || endIndex < startIndex) {
    fail("README.md is missing the benchmark table markers");
  }
  const before = readme.slice(0, startIndex + START.length);
  const after = readme.slice(endIndex);
  const nextReadme = `${before}\n${expected.table}\n${after}`;

  const targets: Array<{ path: string; current: string | undefined; next: string; label: string }> = [
    ...expected.reportTargets.map((target) => ({
      ...target,
      current: readIfExists(target.path),
    })),
    { path: join(benchDir, "interventions.md"), current: readIfExists(join(benchDir, "interventions.md")), next: expected.interventions, label: "benchmarks/interventions.md" },
    { path: expectationsPath, current: readIfExists(expectationsPath), next: expected.expectationsJson, label: "conformance/benchmark-expectations.json" },
    { path: join(benchDir, "comparison.md"), current: readIfExists(join(benchDir, "comparison.md")), next: expected.comparisonMd, label: "benchmarks/comparison.md" },
    { path: join(benchDir, "comparison.svg"), current: readIfExists(join(benchDir, "comparison.svg")), next: expected.lightSvg, label: "benchmarks/comparison.svg" },
    { path: join(benchDir, "comparison-light.svg"), current: readIfExists(join(benchDir, "comparison-light.svg")), next: expected.lightSvg, label: "benchmarks/comparison-light.svg" },
    { path: join(benchDir, "comparison-dark.svg"), current: readIfExists(join(benchDir, "comparison-dark.svg")), next: expected.darkSvg, label: "benchmarks/comparison-dark.svg" },
    { path: readmePath, current: readme, next: nextReadme, label: "README.md benchmark table" },
  ];

  if (write) {
    for (const target of targets) {
      if (target.current !== target.next) writeFileSync(target.path, target.next);
    }
    console.log(`synced ${expected.receiptCount} benchmark receipts`);
    return;
  }

  const drift = targets.filter((target) => target.current !== target.next).map((target) => target.label);
  if (drift.length > 0) {
    fail(`benchmark surface drifted (${drift.join(", ")}); run bun run bench:sync`);
  }
  console.log(`ok   benchmark surface matches ${expected.receiptCount} receipts`);
}

await sync(process.argv.includes("--write"));
