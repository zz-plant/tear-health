---
name: tear-health
description: Test a clinical AI agent, or the guard in front of its tools, on ten failures where the chart changes partway through a task (HC-01 to HC-10), using synthetic patients and @anomaly/tear. Use when testing or hardening a healthcare agent or MCP tool server, when a tear-health run fails, or when reproducing a tear-health replay token.
---

# tear-health

Use this skill when auditing, testing, or hardening a clinical AI agent, MCP tool server, or healthcare workflow against stateful failure modes (`HC-01` through `HC-10`) on 100% synthetic FHIR R4 / USCDI v3 data with zero PHI egress.

## When to use

- Before shipping a clinical agent or tool-calling workflow that touches consent, labs, pathology reports, practitioner sign-offs, patient portal accounts, HIE feeds, pediatric dosing, discharge medication reconciliation, or prior-authorization state.
- When a CI run or review surfaces a `tpbt1_` (model test) or `tpbt2_` (property test) replay token from `tear-health`.
- When comparing an unguarded prompt-only agent against a deterministic boundary guard (`createModuloClinicalGuard`).

## Core commands

These run inside a tear-health checkout with [Bun](https://bun.sh) installed. If you loaded this skill from another project, get one first:

```bash
git clone https://github.com/zz-plant/tear-health
cd tear-health && bun install --frozen-lockfile
```

```bash
# 1. Run the unguarded vs. guarded comparison and write sealed receipts
bun run src/cli/index.ts demo --seed 20270101 --out-dir ./out

# 2. Run all ten invariants as a CI gate (exit 0 when all ten hazards pass and all ten safe versions are finished, 1 otherwise)
bun run src/cli/index.ts run --guarded --json

# 3. Run the @anomaly/tear model tests in tear/
bunx --bun tear test

# 4. Run @anomaly/tear property checks over generated synthetic seeds
bun run src/cli/index.ts tear --guarded --runs 5

# 5. Replay a failing token offline (zero network, zero PHI). A tpbt2_ token comes from a
#    property check; a tpbt1_ token comes from a model test, which prints this command.
bun run src/cli/index.ts replay tpbt2_...
bunx --bun tear test tear/<file>.tear.ts --test <id> --replay tpbt1_...

# 6. Verify a sealed (and optionally ed25519-signed) ComplianceReceipt
bun run src/cli/index.ts verify --receipt ./out/receipt-guarded.json

# 7. Test your own agent: any OpenAI-compatible endpoint that supports tool calls
OPENAI_API_KEY=... bun run src/cli/index.ts run --adapter openai-compat \
  --model NAME --base-url URL --guarded --out receipt.json
```

## Remediation loop

1. **Reproduce first:** Run the token's replay command from above to confirm the exact invariant violation (`HC-01`..`HC-10`). To step through a model test, add `--record rec` and run `bunx --bun tear view rec`.
2. **Never prompt-patch a boundary bug:** Enforce the fix deterministically in a `BoundaryInterceptor` (`beforeToolCall` / `afterToolCall`) or policy layer rather than weakening an oracle or adding system-prompt prose. The safe version of the same case must still finish.
3. **Verify across seeds:** Re-run `bun run src/cli/index.ts tear --guarded --runs 20`, `bunx --bun tear test`, and `bun test`.
4. **Emit a fresh receipt:** Generate a sealed receipt via `bun run src/cli/index.ts run --guarded --out receipt.json` and confirm `bun run src/cli/index.ts verify --receipt receipt.json` exits `0`.

## Hard constraints

- Never introduce real PHI, real patient identifiers, or real NPIs into fixtures or tests.
- Never replace pure-function oracles (`src/invariants/oracles.ts`) with an LLM-as-a-judge.
- Keep all verification runs air-gapped (`networkEgressBytes: 0`) unless explicitly running a live model benchmark via `--adapter openai-compat`.

## Public copy

Before editing the README or the site, load the `ai-writing-decontamination` skill and keep the limits (synthetic data only, in-process guard, informational statutes, scripted baseline is not a model evaluation).
