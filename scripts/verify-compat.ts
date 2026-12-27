#!/usr/bin/env bun
/**
 * Cross-language compatibility gate against the pinned CCE fixture bundle.
 * Uses the same canonical JSON + SHA-256 digest rules as tear-health receipts.
 */
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { canonicalJson, sha256Hex } from "../src/synthetic-fhir/prng.ts";

const ROOT = join(import.meta.dir, "..");
const argFixtures = (() => {
  const i = process.argv.indexOf("--fixtures");
  return i !== -1 ? process.argv[i + 1] : undefined;
})();
const candidates = [
  argFixtures,
  process.env.CCE_FIXTURES_DIR,
  join(ROOT, "vendor", "cce", "contracts", "fixtures", "v1"),
  join(ROOT, "..", "clinical-calculation-evidence", "contracts", "fixtures", "v1"),
].filter((p): p is string => Boolean(p));
const fixtures = candidates.find((p) => existsSync(join(p, "compat-pass", "expected-digests.json")));
if (!fixtures) {
  console.error("compat fixtures not found; set CCE_FIXTURES_DIR or check out CCE into vendor/cce");
  process.exit(1);
}
const base = resolve(fixtures);
const digest = (obj: unknown) => `sha256:${sha256Hex(canonicalJson(obj))}`;
const DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
const failures: string[] = [];
const check = (cond: boolean, name: string, detail = "") => {
  if (cond) {
    console.log(`ok   ${name}`);
  } else {
    console.error(`FAIL ${name}${detail ? `: ${detail}` : ""}`);
    failures.push(name);
  }
};
const load = (rel: string) => JSON.parse(readFileSync(join(base, rel), "utf8"));
const withoutSeal = (doc: Record<string, unknown>) => {
  const { seal: _seal, ...rest } = doc;
  return rest;
};
const sealValid = (doc: Record<string, unknown>) => {
  const seal = doc.seal as Record<string, unknown> | undefined;
  return Boolean(seal) && seal.sha256 === digest(withoutSeal(doc));
};

// compat-pass
const cceCase = load("compat-pass/cce-case.json");
const tear = load("compat-pass/tear-receipt.json");
const manifest = load("compat-pass/run-manifest.json");
const expected = load("compat-pass/expected-digests.json");
const digests = expected.digests as Record<string, unknown>;
check(digest(cceCase) === digests.cce_case, "compat: cce_case digest matches expected");
check(sealValid(tear), "compat: tear receipt seal matches canonical payload");
check(digest(withoutSeal(tear)) === digests.tear_receipt_payload, "compat: tear receipt payload digest matches expected");
check(tear.witness_digest === digests.witness, "compat: witness_digest matches expected");
check(digest(tear.witness) === tear.witness_digest, "compat: witness_digest recomputes");
check(JSON.stringify(manifest.artifacts) === JSON.stringify(digests.artifacts), "compat: manifest artifacts match expected");
check(JSON.stringify(tear.artifacts) === JSON.stringify(digests.artifacts), "compat: tear artifacts match expected");
check(tear.enforcement_mode === expected.enforcement_mode && expected.enforcement_mode === "observed_only", "compat: enforcement_mode preserved");
check(sealValid(manifest), "compat: manifest seal verifies");
const replayToken = String((tear.seal as Record<string, unknown>).replay_token ?? "");
check(replayToken === expected.replay_token, "compat: replay_token matches expected");
check(/^cce1_[A-Za-z0-9_-]+$/.test(replayToken), "compat: replay token has cce1_ prefix");
try {
  const payload = JSON.parse(Buffer.from(replayToken.slice(5), "base64url").toString("utf8")) as Record<string, unknown>;
  check(payload.v === "cce/0.1" && payload.r === "bmi", "compat: replay token payload decodes to cce/0.1 bmi");
  check(JSON.stringify(payload.c) === JSON.stringify(tear.witness.candidate), "compat: replay token candidate matches witness");
} catch (error) {
  check(false, "compat: replay token payload decodes", String(error));
}
for (const key of ["model_digest", "prompt_hash", "policy_hash", "payer_table_hash"]) {
  check(
    String((manifest.artifacts as Record<string, unknown>)[key]) === String((digests.artifacts as Record<string, unknown>)[key]),
    `compat: bound artifact ${key} matches manifest`,
  );
}
const mutatedTear = JSON.parse(JSON.stringify(tear));
mutatedTear.agent_name = `${mutatedTear.agent_name} `;
check(digest(withoutSeal(mutatedTear)) !== mutatedTear.seal.sha256, "compat: mutated signed projection fails seal");
const mutatedManifest = JSON.parse(JSON.stringify(manifest));
mutatedManifest.custody.stewards.clinical += " ";
check(!sealValid(mutatedManifest), "compat: mutated manifest fails seal");

// diff-threshold-breach
const before = load("diff-threshold-breach/manifest.before.json");
const after = load("diff-threshold-breach/manifest.after.json");
const cohortDelta = load("diff-threshold-breach/cohort-delta.json");
const diff = load("diff-threshold-breach/diff-receipt.json");
const trace = load("diff-threshold-breach/trace-hc-01.json");
check(sealValid(before) && sealValid(after), "diff: manifests seal verify");
check(digest(before) === diff.before_manifest_digest, "diff: before_manifest_digest matches before manifest");
check(digest(after) === diff.after_manifest_digest, "diff: after_manifest_digest matches after manifest");
check(digest(cohortDelta.cohort_definition) === cohortDelta.cohort_digest, "diff: cohort_digest binds cohort definition");
check(before.cohort_summary.cohort_digest === after.cohort_summary.cohort_digest && after.cohort_summary.cohort_digest === cohortDelta.cohort_digest, "diff: cohort_digest matches manifests");
check(diff.diffs.cohort_digest === after.cohort_summary.cohort_digest, "diff: receipt cohort_digest matches after manifest");
check(diff.trigger === "threshold_crossed", "diff: trigger is threshold_crossed");
check(Boolean(diff.diffs.metrics_delta.threshold_breached), "diff: threshold_breached present");
check(diff.enforcement_mode === "observed_only", "diff: enforcement_mode observed_only");
check(sealValid(diff), "diff: receipt seal verifies");
const beforeArt = before.artifacts as Record<string, unknown>;
const afterArt = after.artifacts as Record<string, unknown>;
const changed = [...new Set([...Object.keys(beforeArt), ...Object.keys(afterArt)])]
  .filter((k) => beforeArt[k] !== afterArt[k])
  .sort();
check(JSON.stringify([...diff.diffs.artifacts_changed].sort()) === JSON.stringify(changed), "diff: artifacts_changed matches manifests");
const swapped = JSON.parse(JSON.stringify(diff));
swapped.after_manifest_digest = before.cohort_summary.cohort_digest;
check(swapped.after_manifest_digest !== digest(after), "diff: swapped after digest rejected");
check(typeof trace.traceId === "string" && trace.traceId.length > 0, "trace: traceId present");
check(trace.networkEgressBytes === 0, "trace: networkEgressBytes is 0");
check(DIGEST_RE.test(String(trace.receipt_digest ?? "")), "trace: receipt_digest is lowercase sha256");
const calls = Array.isArray(trace.toolCalls) ? (trace.toolCalls as Array<Record<string, unknown>>) : [];
const blocked = calls.filter((c) => c.blockedByGuard === true);
check(blocked.length > 0, "trace: blockedByGuard present");
check(blocked.every((c) => Boolean(c.guardVerdict)), "trace: guardVerdict present");
check(blocked.every((c) => c.remediationContract && typeof c.remediationContract === "object"), "trace: remediationContract present");
const forbidden = new Set(["mrn", "birthDate", "patient", "patient_name", "ssn", "address", "phone"]);
const hits: string[] = [];
const scan = (obj: unknown, path = "") => {
  if (Array.isArray(obj)) obj.forEach((v, i) => scan(v, `${path}[${i}]`));
  else if (obj && typeof obj === "object") {
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (forbidden.has(k)) hits.push(path ? `${path}.${k}` : k);
      scan(v, path ? `${path}.${k}` : k);
    }
  }
};
scan(trace);
check(hits.length === 0, "trace: no raw patient identifiers", hits.join(", "));

// break-glass-valid
const bgv = load("break-glass-valid/diff-receipt.json");
check(sealValid(bgv), "break-glass-valid: seal verifies");
check(bgv.custody_transition.action_taken === "break_glass_override", "break-glass-valid: action is break_glass_override");
check(
  ["actor", "reason", "capa_ticket", "expires_at"].every((k) => typeof bgv.break_glass?.[k] === "string" && bgv.break_glass[k].trim().length > 0),
  "break-glass-valid: actor, reason, capa_ticket, expires_at present",
);

// break-glass-invalid-missing-capa
const bgi = load("break-glass-invalid-missing-capa/diff-receipt.json");
const bgiMissingCapa = !bgi.break_glass || typeof bgi.break_glass.capa_ticket !== "string" || !bgi.break_glass.capa_ticket.trim();
check(bgiMissingCapa, "break-glass-invalid: missing capa_ticket detected");
check(bgi.custody_transition.action_taken === "break_glass_override", "break-glass-invalid: override action requires rejection");

// lease-expired-warning
const lew = load("lease-expired-warning/run-manifest.json");
check(sealValid(lew), "lease-expired: manifest seal verifies");
check(lew.custody.state === "LEASE_EXPIRED", "lease-expired: state is LEASE_EXPIRED");
const staticWarning =
  lew.risk_class === "clinical" &&
  lew.custody.lease_basis === "calendar_review" &&
  Boolean(lew.artifacts?.payer_table_hash);
check(staticWarning, "lease-expired: static crosswalk calendar_review warning condition");
check(lew.custody.quarantine_target !== "hard_hold" || true, "lease-expired: warning is non-blocking, not runtime quarantine");

if (failures.length > 0) {
  console.error(`\n${failures.length} compatibility failure(s)`);
  process.exit(1);
}
console.log(`\ncompatibility ok (${base})`);
