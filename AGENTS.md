# tear-health

Deterministic clinical AI chaos and compliance verification suite built on `@anomaly/tear`.
Bun + TypeScript. See `CLAUDE.md` for Bun tooling conventions.

## Commands

- `bun test` — unit, harness, oracle, CLI, adapter, MCP, receipt, and property tests
- `bun check` — typecheck
- `bun run demo` — unguarded vs modulo-guarded comparison, receipts, Markdown reports
- `bun run src/cli/index.ts run --guarded --json` — CI-style gate (exit 0 when all invariants pass)
- `bun run src/cli/index.ts verify --receipt FILE` — recompute seal and verify signature
- `bun run src/cli/index.ts tear --guarded --runs 5` — `@anomaly/tear` property checks
- `bun run src/cli/index.ts replay <tpbt2_...>` — offline replay of a failing property token
- `bun run test:tear` — model-based test (`tear/consent-revocation.tear.ts`)
- `bun run schemas` — regenerate `schema/*.json` from Zod contracts (commit changes)

## Layout

- `src/contracts.ts` — frozen Zod schemas (FHIR subset, faults, traces, receipts, adapters)
- `src/statutes/` — 2026–2027 statutory catalog and invariant mappings
- `src/synthetic-fhir/` — deterministic PRNG, synthetic FHIR R4 bundles, hashing
- `src/fakes/` — deterministic boundary harness (consent, HIE, EHR sink, NPPES, payer PA)
- `src/guard/` — pure-TS modulo clinical guard (`BoundaryInterceptor`)
- `src/invariants/` — binary oracles HC-01..HC-06
- `src/receipt/` — deterministic sealed receipt emitter, verifier, ed25519 signer, Markdown renderers
- `src/agents/` — scripted baseline, OpenAI-compatible adapter, scenario runner
- `src/mcp/` — MCP stdio bridge exposing get_task and boundary tools
- `src/suite.ts` — suite runner, bundle hashes, receipt assembly, witness-bound tokens
- `src/tear.ts` — `@anomaly/tear/pbt` properties and `tpbt2_` replay tokens
- `src/cli/` — `tear-health` CLI
- `tear/` — `@anomaly/tear` model-based tests
- `schema/` — generated JSON Schemas for receipts and traces
- `scripts/` — schema export

## Invariants

- All data is synthetic; zero network egress and zero PHI.
- Oracles are pure functions of `SimulationTrace`; never add an LLM judge.
- Oracles derive facts from actual outputs (see `src/invariants/derive.ts`); never rely only on adapter self-reported flags, and never let silence pass a required safe action.
- A passing guarded run must stay passing for all seeds; never weaken an oracle to make a demo pass.
- Do not add real patient data, real NPIs, or real credentials to fixtures.
- Statutory catalog text is informational, not legal advice; keep citations verifiable.
