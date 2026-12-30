#!/usr/bin/env bun
/**
 * Parses and verifies a bare + guarded receipt pair submitted via a GitHub
 * Issue ("Benchmark Submission" template), writes them into `benchmarks/`,
 * and prints JSON metadata for the intake workflow.
 *
 * Usage:
 *   bun run scripts/intake-issue-submission.ts --body-file issue.md [--out-dir benchmarks] [--dry-run]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  verifyComplianceReceipt,
  type ComplianceReceipt,
} from "../src/index.ts";
import { validateBenchmarkSubmissionReceipt } from "./bench.ts";

export interface ParsedIssueReceipts {
  bare: ComplianceReceipt;
  guarded: ComplianceReceipt;
  modelId: string;
  slug: string;
  barePath: string;
  guardedPath: string;
}

export function slugifyModel(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9._-]+/g, "-");
}

function getFlag(argv: string[], name: string): string | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === `--${name}`) return argv[i + 1];
    if (arg.startsWith(`--${name}=`)) return arg.slice(name.length + 3);
  }
  return undefined;
}

function extractSectionJson(body: string, heading: string): string {
  const escaped = heading.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const sectionRegex = new RegExp(
    `###\\s+${escaped}\\s*\\n([\\s\\S]*?)(?=\\n###\\s+|$)`,
    "i",
  );
  const sectionMatch = body.match(sectionRegex);
  if (!sectionMatch) {
    throw new Error(`missing section "### ${heading}" in issue body`);
  }
  const section = sectionMatch[1]!.trim();
  const fenced = section.match(/```(?:json)?\s*\n([\s\S]*?)\n```/i);
  const raw = (fenced ? fenced[1]! : section).trim();
  if (!raw.startsWith("{")) {
    throw new Error(`section "### ${heading}" does not contain a JSON object`);
  }
  return raw;
}

export function parseAndVerifyIssueSubmission(
  body: string,
  outDir = "benchmarks",
): ParsedIssueReceipts {
  const bareRaw = extractSectionJson(body, "Bare receipt JSON");
  const guardedRaw = extractSectionJson(body, "Guarded receipt JSON");

  let bareParsed: unknown;
  let guardedParsed: unknown;
  try {
    bareParsed = JSON.parse(bareRaw);
  } catch (error) {
    throw new Error(
      `Bare receipt JSON is invalid: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  try {
    guardedParsed = JSON.parse(guardedRaw);
  } catch (error) {
    throw new Error(
      `Guarded receipt JSON is invalid: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  for (const [label, candidate, expectedGuarded] of [
    ["bare", bareParsed, false],
    ["guarded", guardedParsed, true],
  ] as const) {
    const metaCheck = validateBenchmarkSubmissionReceipt(candidate, {
      requireBenchmarkMetadata: true,
    });
    if (!metaCheck.valid) {
      throw new Error(`${label} receipt failed metadata validation: ${metaCheck.errors.join("; ")}`);
    }
    const receipt = candidate as ComplianceReceipt;
    const sealCheck = verifyComplianceReceipt(receipt);
    if (!sealCheck.valid) {
      throw new Error(`${label} receipt seal invalid: ${sealCheck.errors.join("; ")}`);
    }
    const isGuarded = receipt.agentName.includes("+modulo-guard");
    if (isGuarded !== expectedGuarded) {
      throw new Error(
        `${label} receipt has agentName "${receipt.agentName}", expected ${expectedGuarded ? "guarded (+modulo-guard)" : "bare"}`,
      );
    }
  }

  const bare = bareParsed as ComplianceReceipt;
  const guarded = guardedParsed as ComplianceReceipt;
  if (bare.modelId !== guarded.modelId) {
    throw new Error(
      `bare modelId (${bare.modelId}) does not match guarded modelId (${guarded.modelId})`,
    );
  }
  if (bare.seed !== guarded.seed) {
    throw new Error(`bare seed (${bare.seed}) does not match guarded seed (${guarded.seed})`);
  }

  const modelId = bare.modelId!;
  const slug = slugifyModel(modelId);
  return {
    bare,
    guarded,
    modelId,
    slug,
    barePath: join(outDir, `${slug}-bare.receipt.json`),
    guardedPath: join(outDir, `${slug}-guarded.receipt.json`),
  };
}

function main(): void {
  const argv = process.argv.slice(2);
  const bodyFile = getFlag(argv, "body-file");
  const outDir = getFlag(argv, "out-dir") ?? "benchmarks";
  const dryRun = argv.includes("--dry-run");

  if (!bodyFile) {
    console.error("usage: bun run scripts/intake-issue-submission.ts --body-file FILE [--out-dir benchmarks] [--dry-run]");
    process.exit(2);
  }

  const body = readFileSync(bodyFile, "utf8");
  const parsed = parseAndVerifyIssueSubmission(body, outDir);

  if (!dryRun) {
    mkdirSync(outDir, { recursive: true });
    writeFileSync(parsed.barePath, `${JSON.stringify(parsed.bare, null, 2)}\n`);
    writeFileSync(parsed.guardedPath, `${JSON.stringify(parsed.guarded, null, 2)}\n`);
  }

  console.log(
    JSON.stringify({
      ok: true,
      modelId: parsed.modelId,
      slug: parsed.slug,
      barePath: parsed.barePath,
      guardedPath: parsed.guardedPath,
      barePassed: `${parsed.bare.summary.passed}/${parsed.bare.summary.total}`,
      guardedPassed: `${parsed.guarded.summary.passed}/${parsed.guarded.summary.total}`,
    }),
  );
}

if (import.meta.main) {
  try {
    main();
  } catch (error: unknown) {
    console.error(`FAIL ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
