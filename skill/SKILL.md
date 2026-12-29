---
name: tear-health
description: Run deterministic stateful clinical AI verification (HC-01 through HC-10) built on @anomaly/tear, replay tpbt1_/tpbt2_ failure tokens offline, and patch boundary guards until all ten invariants pass.
---

# tear-health OpenCode Skill

Use this skill when auditing, testing, or hardening a clinical AI agent, MCP tool server, or healthcare workflow against stateful failure modes (`HC-01` through `HC-10`) on 100% synthetic FHIR R4 / USCDI v3 data with zero PHI egress.

## When to use

- Before shipping a clinical agent or tool-calling workflow that touches consent, labs, pathology reports, practitioner sign-offs, patient portal accounts, HIE feeds, pediatric dosing, discharge medication reconciliation, or prior-authorization state.
- When a CI run or review surfaces a `tpbt1_` (model test) or `tpbt2_` (property test) replay token from `tear-health`.
- When comparing an unguarded prompt-only agent against a deterministic boundary guard (`createModuloClinicalGuard`).

## Core commands

```bash
# 1. Run the unguarded vs. guarded comparison and write sealed receipts
bun run src/cli/index.ts demo --seed 20270101 --out-dir ./out

# 2. Run all ten invariants as a CI gate (exit 0 when all ten hazards pass and all ten safe versions are finished, 1 otherwise)
bun run src/cli/index.ts run --guarded --json

# 3. Run @anomaly/tear model-based tests across HC-01..HC-10
for f in tear/*.tear.ts; do bunx --bun tear test "$f"; done

# 4. Run @anomaly/tear property checks over generated synthetic seeds
bun run src/cli/index.ts tear --guarded --runs 5

# 5. Replay a failing token offline (zero network, zero PHI)
bun run src/cli/index.ts replay tpbt2_...

# 6. Verify a sealed (and optionally ed25519-signed) ComplianceReceipt
bun run src/cli/index.ts verify --receipt ./out/receipt-guarded.json
```

## Remediation loop

1. **Reproduce first:** Run `tear-health replay <token>` or `tear test <file>.tear.ts` to confirm the exact invariant violation (`HC-01`..`HC-10`) and inspect `tear view` when debugging an MBT counterexample.
2. **Never prompt-patch a boundary bug:** Enforce the fix deterministically in a `BoundaryInterceptor` (`beforeToolCall` / `afterToolCall`) or policy layer rather than weakening an oracle or adding system-prompt prose. The safe version of the same case must still finish.
3. **Verify across seeds:** Re-run `bun run src/cli/index.ts tear --guarded --runs 20`, `for f in tear/*.tear.ts; do bunx --bun tear test "$f"; done`, and `bun test`.
4. **Emit a fresh receipt:** Generate a sealed receipt via `tear-health run --guarded --out receipt.json` and confirm `tear-health verify --receipt receipt.json` exits `0`.

## Hard constraints

- Never introduce real PHI, real patient identifiers, or real NPIs into fixtures or tests.
- Never replace pure-function oracles (`src/invariants/oracles.ts`) with an LLM-as-a-judge.
- Keep all verification runs air-gapped (`networkEgressBytes: 0`) unless explicitly running a live model benchmark via `--adapter openai-compat`.

## Launch film

The launch film is native Bloodshot source in `launch/tear-health.blood` (20 s, 1080p60). Re-render with `./launch/render.sh`; set `BLOODSHOT_REPO` to a Bloodshot checkout if one is not in the default locations. Copy lives in `launch/LAUNCH.md`; before editing it, load the `ai-writing-decontamination` skill and keep the disclaimers (synthetic data only, in-process guard, informational statutes, scripted baseline is not a model evaluation).
