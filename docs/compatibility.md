# Compatibility and migrations

## Versioned surfaces

| Surface | Version | Breaking-change rule |
| --- | --- | --- |
| Compliance receipt JSON | `$schema` v0.1 | Changing a required field, digest meaning, or seal input requires a new schema version and a migration note. |
| Simulation trace | `SimulationTraceSchema` | Schema changes ship with a `schema_version` bump and updated conformance fixtures. |
| CLI flags and exit codes | `tear-health 0.1.x` | Removing or renaming a flag is a breaking change; add a new flag, migrate callers, then remove. |
| Replay tokens | `tpbt2_` (accepts `tpbt1_`) | Token format is owned by `@anomaly/tear`; do not hand-edit tokens. |
| Invariant set | `HC-01`..`HC-10` | Adding an invariant is additive; removing or renumbering one is breaking. |

## Expand and contract

For schema or receipt changes:

1. **Expand:** add the new field or schema version while still emitting/accepting the old shape. Keep verification able to read both.
2. **Migrate:** provide a script or command that converts stored receipts/traces; regenerate benchmark receipts and conformance fixtures.
3. **Contract:** remove the old reader/writer only after fixtures, docs, and downstream consumers move. Delete the old path in the same change.

## Rollback playbook

- Revert the release commit or deploy the previous tag; receipts are content-addressed, so old receipts remain verifiable if the checker version matches their `toolchain_digest`.
- If a schema change is bad, keep the new schema version readable during rollback; do not rewrite receipts in place.
- Clear local caches (`.tear-failures/`, `target/` in Bloodshot checkouts) and rerun `bun run conformance` plus `scripts/game-day.sh` before re-tagging.
- Pin the previous package/commit for consumers; document the rollback in `CHANGELOG.md`.

## Release notes

`release-please` generates `CHANGELOG.md` from Conventional Commits. Mark breaking changes with `!` (`feat!:`) or a `BREAKING CHANGE:` footer and add the migration steps above.
