#!/usr/bin/env bun
/**
 * Cross-repo contract check against clinical-calculation-evidence (CCE).
 * Skipped (exit 0) when the sibling checkout is not present.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = join(import.meta.dir, "..");
const candidates = [
  process.env.CCE_REPO,
  join(root, "..", "clinical-calculation-evidence"),
  join(root, "vendor", "cce"),
].filter((p): p is string => Boolean(p));
const cce = candidates.find((p) => existsSync(join(p, "rules", "manifest.json")));
if (!cce) {
  console.log("contract: CCE sibling checkout not found; skipping");
  process.exit(0);
}
const base = resolve(cce);
const failures: string[] = [];
const check = (cond: boolean, msg: string) => {
  if (cond) console.log(`ok   ${msg}`);
  else {
    console.error(`FAIL ${msg}`);
    failures.push(msg);
  }
};

const manifest = JSON.parse(readFileSync(join(base, "rules", "manifest.json"), "utf8")) as {
  schema_version: string;
  rules: Array<{ rule_id: string }>;
};
const ruleIds = new Set(manifest.rules.map((r) => r.rule_id));
for (const id of [
  "egfr_ckd_epi_2021",
  "cockcroft_gault",
  "vancomycin_loading_dose",
  "qtc_bazett",
  "pediatric_mg_kg_dose",
]) {
  check(ruleIds.has(id), `CCE manifest contains companion rule ${id}`);
  check(existsSync(join(base, "vectors", `${id}.json`)), `CCE vector suite exists for ${id}`);
}
check(manifest.schema_version === "cce/0.1", "CCE schema version is cce/0.1");
check(existsSync(join(base, "schema", "cce-v0.schema.json")), "CCE JSON Schema present");

const digest = /^sha256:[0-9a-f]{64}$/;
for (const name of ["record_bmi_ok.json", "record_bmi_wrong.json"]) {
  const record = JSON.parse(readFileSync(join(base, "examples", name), "utf8")) as {
    provenance?: Record<string, unknown>;
  };
  check(
    Boolean(record.provenance) &&
      Object.values(record.provenance ?? {}).some((v) => typeof v === "string" && digest.test(v)),
    `CCE example ${name} carries full 256-bit provenance digests`,
  );
}

const readme = readFileSync(join(root, "README.md"), "utf8");
check(readme.includes("zz-plant/clinical-calculation-evidence"), "tear-health README references CCE companion");
check(readme.includes("HC-10"), "tear-health README lists HC-10");

if (failures.length > 0) {
  console.error(`\n${failures.length} cross-repo contract failure(s)`);
  process.exit(1);
}
console.log(`\ncross-repo contract ok (${base})`);
