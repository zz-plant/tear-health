#!/usr/bin/env bash
# Single-command bootstrap for tear-health contributors and coding agents.
set -euo pipefail
cd "$(dirname "$0")/.."

if ! command -v bun >/dev/null 2>&1; then
  echo "bun is required (pinned in .tool-versions: bun 1.4.5)" >&2
  exit 1
fi
echo "== bun $(bun --version)"
bun install --frozen-lockfile
bun run check
bun test
echo "== bootstrap complete: try 'bun run demo' or 'bun run conformance'"
