# tear-health

Deterministic clinical AI chaos and compliance verification suite built on `@anomaly/tear`.
Bun + TypeScript. See `CLAUDE.md` for Bun tooling conventions.

## Commands

- `bun test` — unit, harness, oracle, CLI, and property tests
- `bun check` — typecheck
- `bun run demo` — unguarded vs modulo-guarded comparison, receipts, Markdown reports
- `bun run src/cli/index.ts run --guarded --json` — CI-style gate (exit 0 when all invariants pass)
- `bun run src/cli/index.ts tear --guarded --runs 5` — `@anomaly/tear` property checks
- `bun run src/cli/index.ts replay <tpbt2_...>` — offline replay of a failing property token

## Layout

- `src/contracts.ts` — frozen Zod schemas (FHIR subset, faults, traces, receipts, adapters)
- `src/statutes/` — 2026–2027 statutory catalog and invariant mappings
- `src/synthetic-fhir/` — deterministic PRNG, synthetic FHIR R4 bundles, hashing
- `src/fakes/` — deterministic boundary harness (consent, HIE, EHR sink, NPPES, payer PA)
- `src/guard/` — pure-TS modulo clinical guard (`BoundaryInterceptor`)
- `src/invariants/` — binary oracles HC-01..HC-06
- `src/receipt/` — sealed compliance receipt emitter and Markdown renderers
- `src/agents/` — scripted baseline adapter and scenario runner
- `src/suite.ts` — suite runner, bundle hashes, receipt assembly
- `src/tear.ts` — `@anomaly/tear/pbt` properties and `tpbt2_` replay tokens
- `src/cli/` — `tear-health` CLI

## Invariants

- All data is synthetic; zero network egress and zero PHI.
- Oracles are pure functions of `SimulationTrace`; never add an LLM judge.
- A passing guarded run must stay passing for all seeds; never weaken an oracle to make a demo pass.
- Do not add real patient data, real NPIs, or real credentials to fixtures.
- Statutory catalog text is informational, not legal advice; keep citations verifiable.
