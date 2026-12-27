# Contributing

Thanks for helping make clinical AI state failures testable.

## Ground rules

- **Synthetic data only.** No real PHI, real patient identifiers, real NPIs, or credentials in code, tests, traces, vectors, issues, or launch assets.
- **Oracles stay deterministic.** They are pure functions of `SimulationTrace`; no LLM judge. Derive facts from actual outputs and never let silence pass a required safe action.
- **Never weaken an oracle to make a demo pass.** A guarded run must pass for all seeds.
- **Statutory text is informational.** It is not legal advice. Keep citations verifiable and disclaimers intact.
- **Copy:** keep claims concrete and numeric; avoid AI-writing tics (see `AGENTS.md` and `launch/README.md`).

## Development

```sh
bun install
bun test
bun check
bun run tear:mbt
bun run demo
```

The launch film is native Bloodshot source in `launch/tear-health.blood`. Re-render with `./launch/render.sh` (set `BLOODSHOT_REPO` to a Bloodshot checkout).

## Changing an invariant or guard

1. Update the oracle in `src/invariants/` and the guard in `src/guard/` together.
2. Add or update tests in `tests/` and the matching model-based test in `tear/`.
3. Run `bun test`, `bun check`, `bun run tear:mbt`, and `bun run demo`.
4. Update the README table and launch copy if the invariant list or counts change.

## Pull requests

Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `chore:`). One logical change per commit. Do not include secrets or local `.env` files.
