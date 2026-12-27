#!/usr/bin/env bun
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ALLOWED = [
  /^MIT$/i,
  /^Apache-2\.0$/i,
  /^BSD-[23]-Clause$/i,
  /^BSD$/i,
  /^ISC$/i,
  /^0BSD$/i,
  /^CC0-1\.0$/i,
  /^Unlicense$/i,
  /^Python-2\.0$/i,
  /^MPL-2\.0$/i,
  /^MIT OR Apache-2\.0$/i,
  /^Apache-2\.0 OR MIT$/i,
];
const DENIED = [/\bAGPL\b/i, /\bGPL-[23]\b/i, /\bSSPL\b/i, /\bUNLICENSED\b/i, /\bBUSL\b/i];

const root = join(import.meta.dir, "..", "node_modules");
const findings: Array<{ pkg: string; license: string }> = [];
const seen = new Map<string, number>();

if (!existsSync(root)) {
  console.error("node_modules not found; run bun install first");
  process.exit(1);
}

for (const entry of readdirSync(root)) {
  if (entry.startsWith(".")) continue;
  const pkgPath = join(root, entry, "package.json");
  if (!existsSync(pkgPath)) continue;
  const pkg = JSON.parse(readFileSync(pkgPath, "utf8")) as {
    name?: string;
    license?: string;
    licenses?: Array<{ type?: string }>;
  };
  const raw = pkg.license ?? pkg.licenses?.map((l) => l.type ?? "").join(" OR ") ?? "";
  const label = raw.trim() || "UNKNOWN";
  seen.set(label, (seen.get(label) ?? 0) + 1);
  const denied = DENIED.some((re) => re.test(label));
  const allowed = ALLOWED.some((re) => re.test(label));
  if (denied || !allowed) findings.push({ pkg: pkg.name ?? entry, license: label });
}

for (const [license, count] of [...seen.entries()].sort()) {
  console.log(`${String(count).padStart(3)}  ${license}`);
}

if (findings.length > 0) {
  console.error("Disallowed or unknown dependency licenses:");
  for (const finding of findings) console.error(`  - ${finding.pkg}: ${finding.license}`);
  process.exit(1);
}
console.log("licenses ok");
