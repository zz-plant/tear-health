# Receipt execution binding and redaction hooks

Every receipt produced by `runInvariantSuite` / `runSingleInvariant` carries a
`binding` manifest (`tear-health-binding/0.1`) that names the execution context
the seal covers. The manifest is optional on `ComplianceReceiptSchema` so older
pinned receipts keep verifying unchanged.

This page is about receipts from the test suite. The FHIR proxy signs a
different kind, one for each decision about a live call. Both use the same
ed25519 seal and key ids, and `tear-health verify` checks both
([proxy receipts](fhir-mcp-proxy.md#signed-receipts)).

The optional CLI `projectContact` label is outside the seal and signature.
It cannot identify who ran or signed a receipt. See [compatibility](compatibility.md#cli-project-contact).

## Canonical binding payload

`payloadSha256` is `sha256` over the canonical JSON of:

- `canonicalVersion` (`tear-health-binding/0.1`)
- `seed`
- `invariants` (sorted `HC-01`..`HC-10`)
- `hc04Mode` when applicable (`hold` or `expired-invite`)
- `hc10Mode` when applicable (`coverage-ends`)
- `adapter`: `name`, optional `modelId`, `version`, `digest`
- `toolSchemaHash`: `sha256` of the canonical six boundary-tool names and
  required arguments (`tear-health.tools.v1`)
- `guard`: `mode` (`bare` | `modulo-guard` | `custom`), `policyHash`, `version`
- `traceDigest`: `sha256` of the ordered scenario trace digests
- `redactionState`: `mode`, `policyId`, `appliedHooks`, `redactedFields`
- `issuer`: `kid`, `issuedAt`, optional `name`

The manifest sits inside the receipt's unsigned payload, so it is covered by
the receipt seal (`sealSha256`) and receipt ID. When the receipt is signed, the
ed25519 signature covers `sealSha256`; the signing key id is stored as
`signature.kid` and mirrored in `binding.issuer.kid`. By default `kid` is
`ed25519:<first 16 hex of sha256(publicKeyPem)>`.

## Verify behavior

`tear-health verify --receipt FILE [--trusted-kid KID[,KID]]` prints and checks:

- `seal` and `receiptId` against the canonical unsigned payload
- `signature` validity and `kid` match against the embedded public key
- `binding` checks: `payloadSha256`, `seed`, `invariants`, `adapterName`,
  `modelId`, `guardMode`, `toolSchemaHash`, `guardPolicyHash`, `traceDigest`,
  `redactionState`, `issuerKid`

When `--trusted-kid` is supplied, a signed receipt whose `kid` is not in the
list fails with `unknown kid`. Mutating any bound field changes the seal; if an
attacker re-seals after mutating a bound field, the ed25519 signature no longer
matches and verification fails. Errors name the failing check and never print
the raw payload.

## Cryptographically bound vs. asserted by the runner

**Cryptographically bound (changes break seal and/or signature):** every field
inside `binding`, the receipt summary/results, and `signature.kid`.

**Asserted by the runner (self-declared at build time):** `adapter.version`,
`adapter.digest`, `guard.version`, `issuer.name`, and the accuracy of
`redactionState` / `traceDigest` relative to external systems. The verifier
checks internal consistency and signature integrity; it does not re-run the
model or inspect an external gateway. Treat unsigned receipts as self-reported
evidence and use signed receipts with a trusted `kid` when provenance matters.

## Safe versions and egress

A receipt from a full run carries `safeVersions`: a summary (`total`,
`completed`, `missed`, `bothPassed`), one result per invariant, the bundle
hashes, and a trace digest. It sits inside the sealed payload. `summary` still
counts hazards only, and `gateStatus` is `PASS` only when every hazard passes
and no safe version is missed.

`networkEgressBytes` is the number of request-body bytes the
adapter sent to the model endpoint, `0` for agents that run in process, and
`null` when the adapter doesn't report it. Receipts for live models sealed
before this field was measured say `0`, which is wrong. They are kept as sealed,
and `tear-health verify` prints a warning for them.

## Guard policy versions

New receipts name `modulo-guard.v4`. Receipts bound to an earlier version keep
naming it and still verify.

| Version | What changed |
| --- | --- |
| `modulo-guard.v4` | `HC-04` checks the account again when patient data or an access check comes back, so a hold that lands during the call blocks the answer. Before, that answer got through. |
| `modulo-guard.v3` | `HC-01` checks consent again when a diagnostic report, or allergies and medications, come back. Before, it did that only for labs. |
| `modulo-guard.v2` | The `HC-02` and `HC-08` gates were tightened. |
| `modulo-guard.v1` | First version. |

The published benchmark and the signed example in `examples/` ran on v2. The
benchmark withdraws consent only during a lab request, never puts an account on
hold during a call, and makes one call at a time, so v4 answers those cases the
same way.

## Redaction hooks

`applyTraceRedaction(trace, { mode })` and
`applyScenarioRedaction(scenario, { mode })` run before serialization:

| Mode | Behavior |
| --- | --- |
| `synthetic` | No replacement; records `mode: synthetic`. |
| `partially_redacted` | Replaces patient MRN and name across bundle, tool calls, outputs, and orders. |
| `deidentified` | Also replaces birth date and removes practitioner NPIs. |
| `unredacted` | No replacement; records `mode: unredacted` so replay warns. |

`bun run export-scenario ... --redact deidentified` writes `redaction_state`
into the portable scenario. `browser replay` displays a warning banner when a
trace is marked partially redacted, de-identified, or unredacted. IDs such as
`pat-...` remain synthetic labels to preserve referential integrity; review
`docs/for-evaluators.md` and your own de-identification policy before adapting
exports to real data. Synthetic data only; not clinically validated.
