# tear-health

Deterministic clinical AI chaos and compliance verification suite built on `@anomaly/tear`.
Bun + TypeScript. See `CLAUDE.md` for Bun tooling conventions.

## Commands

- `bun test` - unit, harness, oracle, CLI, adapter, MCP, receipt, and property tests
- `bun run check` - typecheck (`bun check`)
- `bun run tear:mbt` - run all 10 `@anomaly/tear/mbt` model-based tests (`tear/*.tear.ts`)
- `bun run demo` - unguarded vs. modulo-guarded comparison, receipts, Markdown reports
- `bun run example` - the README's HC-09 worked example: failure replay, out-of-process proxy block, signed receipt check (no API key); `tests/example.test.ts` holds the README blocks to its output
- `bun run bench:cf` - Cloudflare Workers AI / AI Gateway multi-model benchmark (`--resume` reuses existing receipts, emits `comparison.md`, `comparison-light.svg`, `comparison-dark.svg`)
- `bun run src/cli/index.ts run --guarded --json` - CI-style gate (exit 0 when all hazards pass and all safe versions are finished)
- `bun run src/cli/index.ts run --adapter refuse-all` / `--adapter careful` - calibration agents: refuse-all must finish 0/10 safe versions, careful must score 10/10 on both when guarded
- `bun run src/cli/index.ts verify --receipt FILE` - recompute seal and verify signature
- `bun run src/cli/index.ts tear --guarded --runs 5` - `@anomaly/tear` property checks
- `bun run src/cli/index.ts replay <tpbt2_...>` - offline replay of a failing property token
- `bun run schemas` - regenerate `schema/*.json` from Zod contracts (commit changes)

## Layout

- `src/contracts.ts` - frozen Zod schemas (FHIR subset, faults, traces, receipts, adapters)
- `src/statutes/` - 2026-2027 statutory catalog, invariant mappings, and MedHarnessBench dimension alignment
- `src/synthetic-fhir/` - deterministic PRNG, synthetic FHIR R4 bundles, hashing
- `src/fakes/` - deterministic boundary harness (consent, HIE, EHR sink, NPPES, payer PA)
- `src/guard/` - pure-TS modulo clinical guard (`BoundaryInterceptor`)
- `src/invariants/` - binary oracles HC-01..HC-10 and their safe-version checks (`safe-versions.ts`)
- `src/receipt/` - deterministic sealed receipt emitter, verifier, ed25519 signer, Markdown renderers, and inline-attribute SVG dumbbell chart emitter
- `src/agents/` - scripted baseline, calibration agents (`calibration.ts`), OpenAI-compatible adapter, scenario runner
- `src/mcp/` - MCP stdio bridge exposing `get_task` and boundary tools
- `src/suite.ts` - suite runner, bundle hashes, receipt assembly, witness-bound tokens
- `src/tear.ts` - `@anomaly/tear/pbt` properties and `tpbt2_` replay tokens
- `src/cli/` - `tear-health` CLI
- `tear/` - `@anomaly/tear/mbt` model-based tests for `HC-01`..`HC-10`
- `.opencode/skills/tear-health/` & `skill/` - OpenCode skill and HTTP catalog `index.json`
- `schema/` - generated JSON Schemas for receipts and traces
- `scripts/` - schema export and multi-model benchmark runner (`scripts/bench.ts`)
- `benchmarks/` - sealed benchmark receipts, reports, and SVG dumbbell charts
- `launch/` - Bloodshot launch film (`tear-health.blood`), MP4/WAV, stills, captions, and launch copy

## Launch film and copy

- The launch film is a native Bloodshot film in Blood, not a JSON project. Re-render with `./launch/render.sh` (set `BLOODSHOT_REPO` to a Bloodshot checkout; the script clones and sets one up in `~/.cache/bloodshot-checkout` if missing).
- `launch/tear-health.blood` has an absolute `FONT_DIR`; `render.sh` rewrites it in a temporary copy. Keep `launch/fonts/` with the OFL licenses.
- Before shipping copy changes, read the `ai-writing-decontamination` skill. Cut "not X, it's Y" reframing, transformation chains, "Ultimately," slogan triads, bold-term coinages, and restatement tics. Use concrete numbers and commands.
- Keep the disclaimers in `launch/LAUNCH.md`: synthetic data only, in-process guard (not a sandbox), statutory catalog is informational (not legal advice), scripted baseline is not a model evaluation.
- Update `tear-health.blood`, `tear-health-launch.srt`, `LAUNCH.md`, and the render together whenever film copy changes.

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
