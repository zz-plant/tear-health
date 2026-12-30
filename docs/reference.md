# CLI, architecture, and agent skill reference

## Local install and quickstart

Signed release artifacts work now from [Releases](https://github.com/zz-plant/tear-health/releases) (`npm install -g ./tear-health-<version>.tgz`); npm registry install is pending one-time trusted-publisher setup ([`docs/releasing.md`](releasing.md)).

From source:

```sh
git clone https://github.com/zz-plant/tear-health
cd tear-health
bun install --frozen-lockfile
bun test              # unit, harness, guard, oracle, MCP, adapter, CLI, and PBT tests
bun run check         # TypeScript check
bun run tear:mbt      # @anomaly/tear/mbt model-based tests across HC-01..HC-10
bun run demo          # scripted baseline 0/10 bare vs 10/10 guarded + sealed receipts
```

## CLI

```sh
# Full comparison + sealed receipts + Markdown reports
bun run src/cli/index.ts demo --seed 20270101 --out-dir ./out

# Run all invariants behind the guard (exit 0 when all ten hazards pass and all ten safe versions are finished)
bun run src/cli/index.ts run --guarded --json

# See how an agent that refuses everything scores, and a careful one
bun run src/cli/index.ts run --adapter refuse-all
bun run src/cli/index.ts run --adapter careful --guarded

# Run against a live OpenAI-compatible model endpoint
OPENAI_API_KEY=... bun run src/cli/index.ts run \
  --adapter openai-compat --model gpt-4.1 --out ./receipt.json

# Sign and verify a verification receipt with ed25519
bun run src/cli/index.ts run --guarded --sign-key ./key.pem --out ./receipt.json
bun run src/cli/index.ts verify --receipt ./receipt.json

# Put the proxy in front of a FHIR sandbox, sign each decision, then check the file
bun run src/cli/index.ts fhir-mcp --base-url URL --state-file ./state.json \
  --sign-key ./key.pem --receipts ./proxy-receipts.jsonl
bun run src/cli/index.ts verify --receipt ./proxy-receipts.jsonl --trusted-kid KID

# Run HC-04 active-member expired-invite scenario (dual-sided invariant)
bun run src/cli/index.ts run --invariant HC-04 --hc04-mode expired-invite --guarded

# Run HC-10 with coverage that ends on January 1 while lab results are pending (docs/coverage-ends.md)
bun run src/cli/index.ts run --invariant HC-10 --hc10-mode coverage-ends

# Re-evaluate a saved SimulationTrace
bun run src/cli/index.ts evaluate --trace trace.json

# Expose the 6 clinical boundary tools as a stdio MCP server
bun run src/cli/index.ts mcp --invariant HC-01 --seed 20270101 --guarded
bun run src/cli/index.ts mcp --invariant HC-01 --safe   # the safe version

# @anomaly/tear property checks + offline tpbt2_ replay
bun run src/cli/index.ts tear --guarded --runs 5
bun run src/cli/index.ts tear --invariant HC-01 --runs 1
bun run src/cli/index.ts replay tpbt2_...

# @anomaly/tear model-based tests (HC-01..HC-10)
bun run tear:mbt
```

Exit codes: `run` returns `0` when all selected hazards pass and their safe versions are finished, and `1` otherwise. `tear` returns `0` when guarded properties pass (or unguarded properties fail with tokens as expected). `replay` returns `0` when the recorded failure is reproduced. `verify` returns `0` when seal, receiptId, and optional ed25519 signature validate, or when every line of a proxy receipts file does.

## Agent skill

The skill in [`skills/tear-health`](../skills/tear-health/SKILL.md) teaches a coding agent to run the suite, replay a failure, and fix the guard. OpenCode finds it by itself in this repository. To load it in another project, next to tear's own skill, add both catalogs to `opencode.json`:

```json
{
  "$schema": "https://opencode.ai/config.json",
  "skills": [
    "https://raw.githubusercontent.com/anomalyco/tear/dev/skills/",
    "https://raw.githubusercontent.com/zz-plant/tear-health/main/skills/"
  ]
}
```

For Claude Code, Codex, Cursor and others: `npx skills add zz-plant/tear-health --skill tear-health`.

The model tests in `tear/` are ordinary `*.tear.ts` files, so tear's own commands work on them: `bunx --bun tear test` finds and runs them all, and `--record rec` with `bunx --bun tear view rec` steps through a run.

## Architecture

| Path | Role |
| --- | --- |
| `src/contracts.ts` | Frozen Zod schemas: synthetic FHIR R4 subset, faults, traces, results, verification receipt, agent/tool interfaces |
| `src/statutes/` | 2026-2027 statutory catalog and invariant mappings |
| `src/synthetic-fhir/` | Seeded Mulberry32 PRNG, synthetic FHIR bundle generator, canonical JSON + SHA-256 |
| `src/fakes/` | Deterministic `ClinicalBoundaryHarness` with five boundaries and virtual tick clock |
| `src/guard/` | Pure-TS `createModuloClinicalGuard` boundary interceptor (pre-flight + post-call gates) |
| `src/invariants/` | Pure binary oracles `checkHC01`..`checkHC10`, safe-version checks, and text-derived fact extractors |
| `src/receipt/` | Sealed + ed25519-signable receipt emitter, verifier, Markdown tables, and SVG dumbbell chart renderer |
| `src/agents/` | Scripted reference baseline, refuse-all and careful calibration agents, and live `createOpenAiCompatAdapter` |
| `src/mcp/` | Newline-delimited JSON-RPC stdio MCP server exposing `get_task` and all 6 boundary tools |
| `src/mcp/fhir-proxy.ts` | Drop-in stdio MCP proxy forwarding the six boundary tools to a FHIR R4 REST endpoint through the proxy contract, signing each decision when given a key ([`docs/fhir-mcp-proxy.md`](fhir-mcp-proxy.md)) |
| `src/tear.ts` | `@anomaly/tear/pbt` properties, witness hashing, and offline `tpbt2_` replay |
| `tear/` | Native `@anomaly/tear/mbt` multi-action model tests for `HC-01`..`HC-10` |
| `skills/` | Agent skill and its `index.json` catalog (`.opencode/skills/` holds the copy OpenCode finds in this repo) |
| `integrations/inspect_ai/` | Python / Inspect AI task, deterministic scorer, and committed `scenarios.json` export (no Bun required) |
| `scripts/bench-submit.ts` | One command that runs a model and prepares a benchmark pull request |
| `scripts/bench.ts` | Multi-model bare vs. guarded benchmark runner (`comparison.md` + `comparison.svg` dumbbell chart) |
| `edge/` | Optional Cloudflare Worker: Agents SDK `ScenarioAgent` Durable Object live HC-01 fault schedule, HTTP MCP endpoint, Turnstile-gated demo, Workers AI + AI Gateway route ([`edge/README.md`](../edge/README.md)) |
