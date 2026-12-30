#!/usr/bin/env bun
/**
 * Suppression census gate (aligned with @zz-plant/ci-guards suppression-census).
 * Fails CI if src/ or tests/ introduces typecheck/lint suppressions or skipped/focused tests.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOTS = ["src", "tests"];
const PATTERNS: Array<{ name: string; regex: RegExp }> = [
  { name: "@ts-ignore", regex: /@ts-ignore\b/ },
  { name: "@ts-nocheck", regex: /@ts-nocheck\b/ },
  { name: "@ts-expect-error", regex: /@ts-expect-error\b/ },
  { name: "eslint-disable", regex: /eslint-disable\b/ },
  { name: "skipped-or-focused-test", regex: /\b(?:test|it|describe)\.(?:skip|only)\s*\(/ },
];

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      walk(full, out);
    } else if (full.endsWith(".ts") || full.endsWith(".tsx")) {
      out.push(full);
    }
  }
  return out;
}

const root = join(import.meta.dir, "..");
const findings: string[] = [];

for (const sub of ROOTS) {
  for (const file of walk(join(root, sub))) {
    const rel = file.slice(root.length + 1);
    const lines = readFileSync(file, "utf8").split("\n");
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]!;
      for (const pattern of PATTERNS) {
        if (pattern.regex.test(line)) {
          findings.push(`${rel}:${i + 1} [${pattern.name}] ${line.trim()}`);
        }
      }
    }
  }
}

if (findings.length > 0) {
  console.error("FAIL suppression census found disallowed directives:");
  for (const finding of findings) console.error(`  ${finding}`);
  process.exit(1);
}

console.log("ok   suppression census clean across src/ and tests/");
