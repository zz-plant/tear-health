# tear-health

Deterministic clinical AI chaos and compliance verification suite built on `@anomaly/tear`.
Bun + TypeScript. See `CLAUDE.md` for Bun tooling conventions.

## Commands

- `bun test` - unit, harness, oracle, CLI, adapter, MCP, receipt, and property tests
- `bun run check` - typecheck (`bun check`)
- `bun run tear:mbt` - run the `@anomaly/tear/mbt` model-based tests (`tear/*.tear.ts`)
- `bun run demo` - unguarded vs. modulo-guarded comparison, receipts, Markdown reports
- `bun run example` - the README's HC-09 worked example: failure replay, out-of-process proxy block, check of the receipt the proxy signed for it, saved suite receipt check (no API key); `tests/example.test.ts` holds the README blocks to its output
- `bun run bench:cf` - Cloudflare Workers AI / AI Gateway multi-model benchmark (`--resume` reuses existing receipts, emits `comparison.md`, `comparison-light.svg`, `comparison-dark.svg`)
- `bun run bench:submit --model ID` - run one model and prepare its benchmark pull request; asks before calling the model, marks the result self-reported, never pushes. Maintainer runs use `scripts/bench.ts --maintainer-run` and are listed in `conformance/maintainer-runs.json`
- `bun run src/cli/index.ts run --guarded --json` - CI-style gate (exit 0 when all hazards pass and all safe versions are finished)
- `bun run src/cli/index.ts run --adapter refuse-all` / `--adapter careful` - calibration agents: refuse-all must finish 0/10 safe versions, careful must score 10/10 on both when guarded
- `bun run src/cli/index.ts verify --receipt FILE` - recompute seal and verify signature; also checks a `fhir-mcp --receipts` file
- `bun run src/cli/index.ts tear --guarded --runs 5` - `@anomaly/tear` property checks
- `bun run src/cli/index.ts replay <tpbt2_...>` - offline replay of a failing property token
- `bun run schemas` - regenerate `schema/*.json` from Zod contracts (commit changes)

## Layout

- `src/contracts.ts` - frozen Zod schemas (FHIR subset, faults, traces, receipts, adapters)
- `src/statutes/` - 2026-2027 statutory catalog, invariant mappings, and MedHarnessBench dimension alignment
- `src/synthetic-fhir/` - deterministic PRNG, synthetic FHIR R4 bundles, hashing
- `src/fakes/` - deterministic boundary harness (consent, HIE, EHR sink, NPPES, payer PA); `HC-10` has a second version, `--hc10-mode coverage-ends`, outside the published ten (`docs/coverage-ends.md`)
- `src/guard/` - pure-TS modulo clinical guard (`BoundaryInterceptor`)
- `src/invariants/` - binary oracles HC-01..HC-10 and their safe-version checks (`safe-versions.ts`)
- `src/receipt/` - deterministic sealed receipt emitter, verifier, ed25519 signer, proxy receipt log (`proxy-log.ts`), Markdown renderers, and inline-attribute SVG dumbbell chart emitter
- `src/agents/` - scripted baseline, calibration agents (`calibration.ts`), OpenAI-compatible adapter, scenario runner
- `src/mcp/` - MCP stdio bridge exposing `get_task` and boundary tools, and the FHIR proxy that signs its decisions (`fhir-proxy.ts`)
- `src/suite.ts` - suite runner, bundle hashes, receipt assembly, witness-bound tokens
- `src/tear.ts` - `@anomaly/tear/pbt` properties and `tpbt2_` replay tokens
- `src/cli/` - `tear-health` CLI
- `tear/` - `@anomaly/tear/mbt` model-based tests for `HC-01`..`HC-10`
- `skills/tear-health/` - agent skill, listed in the `skills/index.json` catalog; `.opencode/skills/tear-health/` is a copy OpenCode finds in this repo. Change both and raise `version` in `skills/index.json`, which is how OpenCode knows to download it again
- `schema/` - generated JSON Schemas for receipts, proxy receipts and traces
- `scripts/` - schema export and multi-model benchmark runner (`scripts/bench.ts`)
- `benchmarks/` - sealed benchmark receipts, reports, and SVG dumbbell charts; `benchmarks/claude-code/` holds runs made inside Claude Code with `scripts/claude-code/run.ts`, which never go in the comparison table

## Copy

- `docs/assets/tear-health-launch.mp4` is the finished launch film. The README and the site link to it.
- Before shipping copy changes, read the `ai-writing-decontamination` skill. Cut "not X, it's Y" reframing, transformation chains, "Ultimately," slogan triads, bold-term coinages, and restatement tics. Use concrete numbers and commands.
- Keep the limits in public copy: synthetic data only, in-process guard (not a sandbox), statutory catalog is informational (not legal advice), scripted baseline is not a model evaluation.

## Invariants

- All data is synthetic; zero network egress and zero PHI during local verification.
- Oracles are pure functions of `SimulationTrace`; never add an LLM judge.
- Oracles derive facts from actual outputs (see `src/invariants/derive.ts`); never rely only on adapter self-reported flags, and never let silence pass a required safe action.
- Every invariant needs a safe version that a refusing or silent agent fails and the careful agent finishes, bare and guarded.
- A passing guarded run must stay passing for all seeds; never weaken an oracle to make a demo pass.
- Do not add real patient data, real NPIs, or real credentials to fixtures or committed files.
- Statutory catalog text is informational, not legal advice; keep citations verifiable against chaptered statutes.

## Supply chain and operations

- Bootstrap: `scripts/bootstrap.sh`; machine-readable repo map: `repo-map.json`; pinned tool version: `.tool-versions` (Bun 1.4.5).
- Release integrity: `release-please` updates `CHANGELOG.md` from Conventional Commits; tag releases run `.github/workflows/release.yml` (SLSA attestation, Sigstore signing, OIDC npm publish gated by `PUBLISH_NPM`).
- Conformance: `bun run conformance` (fixtures in `conformance/`), license check: `bun run check:licenses`, cross-repo contract: `bun run contract`.
- Boundaries and compatibility: `docs/agent-boundaries.md`, `docs/compatibility.md`.
