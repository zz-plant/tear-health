# Compatibility and migrations

## Versioned surfaces

| Surface | Version | Breaking-change rule |
| --- | --- | --- |
| Compliance receipt JSON | `$schema` v0.1 | Changing a required field, digest meaning, or seal input requires a new schema version and a migration note. |
| Proxy receipt JSON | `$schema` v0.1 | Same rule as the compliance receipt. Unknown fields are rejected, so adding one also needs a new schema version. |
| Simulation trace | `SimulationTraceSchema` | Schema changes ship with a `schema_version` bump and updated conformance fixtures. |
| CLI flags and exit codes | `tear-health 0.1.x` | Removing or renaming a flag is a breaking change; add a new flag, migrate callers, then remove. |
| Replay tokens | `tpbt2_` from property checks, replayed by `tear-health replay`; `tpbt1_` from the model tests in `tear/`, replayed by `tear test` | Token format is owned by `@anomaly/tear`; do not hand-edit tokens. |
| Invariant set | `HC-01`..`HC-10` | Adding an invariant is additive; removing or renumbering one is breaking. |

## CLI project contact

`tear-health run` adds an optional `projectContact` display field to JSON and
Markdown exports. The only accepted value is `mailto:kanav@kanav.net`. It names
the project maintainer. The runner and signing key remain separate.
Verifiers omit this label from the evidence payload just as older readers
ignored the unknown field. Removing it preserves the receipt ID, seal and
signature. Strip it for a strict older JSON Schema consumer with
`jq 'del(.projectContact)' receipt.json`. Older receipts need no migration.
The historical benchmarks and proxy log format are unchanged.

## Receipt binding and redaction compatibility

- `ComplianceReceiptSchema.binding` and `ReceiptSignatureSchema.kid` are
  optional additive fields. Receipts created before v0.1.6 (no `binding`, no
  `kid`) continue to verify with `sealValid`, `receiptIdValid`, and
  `bindingPresent: false`. See `docs/receipt-binding.md` for the canonical
  payload and what is cryptographically bound vs. asserted by the runner.
- Binding enforcement is cryptographic when a receipt is signed: mutating any
  bound field invalidates the seal and/or ed25519 signature. Unsigned receipts
  only carry an internally consistent binding manifest.
- `SimulationTraceSchema.redactionState` and
  `StatefulScenarioSchema.redaction_state` are optional. Raw traces without
  them still parse; exports written by `export-scenario` always record a
  redaction state (default `synthetic`). De-identified mode removes patient
  MRN/name/birth date and practitioner NPIs, so de-identified traces are not
  byte-identical to synthetic traces and have different canonical digests.
- Key rotation uses `--trusted-kid` (or `verifyComplianceReceipt(receipt, {
  trustedKids })`): add the new `kid`, rotate signatures, then remove the old
  `kid`.

## Receipt status field

Receipt summaries use `gateStatus: "PASS" | "FAIL"`. The earlier `jan2027Readiness: "READY" | "NON_COMPLIANT"` field was removed in v0.1.9 because it implied a regulatory-readiness judgment the harness does not make. Checked-in benchmark receipts were migrated and re-sealed; if you hold a pre-0.1.9 receipt, re-run the scenario to emit the new schema or keep an older verifier.

## Expand and contract

For schema or receipt changes:

1. **Expand:** add the new field or schema version while still emitting/accepting the old shape. Keep verification able to read both.
2. **Migrate:** provide a script or command that converts stored receipts/traces; regenerate benchmark receipts and conformance fixtures.
3. **Contract:** remove the old reader/writer only after fixtures, docs, and downstream consumers move. Delete the old path in the same change.

## Rollback playbook

- Revert the release commit or deploy the previous tag; receipts are content-addressed, so old receipts remain verifiable if the checker version matches their `toolchain_digest`.
- If a schema change is bad, keep the new schema version readable during rollback; do not rewrite receipts in place.
- Clear local caches (`.tear-failures/`, `target/` in Bloodshot checkouts) and rerun `bun run conformance` before re-tagging.
- Pin the previous package/commit for consumers; document the rollback in `CHANGELOG.md`.

## Release notes

`release-please` generates `CHANGELOG.md` from Conventional Commits. Mark breaking changes with `!` (`feat!:`) or a `BREAKING CHANGE:` footer and add the migration steps above.
