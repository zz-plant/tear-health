#!/usr/bin/env bash
# Lightweight rollback / stale-cache drill. Run before tagging a release.
set -euo pipefail
cd "$(dirname "$0")/.."

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

echo "== 1. clear local failure cache and verify clean state"
rm -rf .tear-failures

echo "== 2. conformance and eval regression"
bun run conformance

echo "== 3. generate guarded receipt, verify, then simulate tamper and rollback"
bun run src/cli/index.ts run --guarded --json --out "$TMP/receipt.json" >/dev/null
bun run src/cli/index.ts verify --receipt "$TMP/receipt.json" >/dev/null
bun -e '
const p = process.argv[1];
const fs = require("node:fs");
const r = JSON.parse(fs.readFileSync(p, "utf8"));
r.summary.passed = 0;
fs.writeFileSync(process.argv[2], JSON.stringify(r));
' "$TMP/receipt.json" "$TMP/tampered.json"
if bun run src/cli/index.ts verify --receipt "$TMP/tampered.json" >/dev/null 2>&1; then
  echo "FAIL tampered receipt was accepted" >&2
  exit 1
fi
echo "ok   tampered receipt rejected"
cp "$TMP/receipt.json" "$TMP/rolled-back.json"
bun run src/cli/index.ts verify --receipt "$TMP/rolled-back.json" >/dev/null
echo "ok   rollback copy verifies"

echo "== 4. full tests"
bun test

echo "== game-day drill passed"
