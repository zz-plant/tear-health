# Compliance and Governance Mapping for Receipts

> Synthetic data only. Informational engineering guidance, not legal advice or a regulatory compliance determination. Verify obligations with qualified counsel.

This guide maps `tear-health` receipts (`ComplianceReceipt`, `ProxyDecisionReceipt`, `ProxyOutcomeReceipt`, and FHIR R4 `AuditEvent` exports) to the questions a health system CISO, CMIO, or compliance officer asks during procurement, HIPAA audit prep, and incident review.

## 1. Which artifact answers which question

| Question | Artifact | Command |
| --- | --- | --- |
| Did our agent pass stateful regression checks before release? | `ComplianceReceipt` (suite JSON + Ed25519 signature) | `tear-health run --guarded --sign-key key.pem --out receipt.json` |
| What did the runtime MCP proxy allow, block, or withhold? | `ProxyDecisionReceipt` + `ProxyOutcomeReceipt` (hash-chained JSONL) | `tear-health fhir-mcp --sign-key key.pem --receipts proxy.jsonl ...` |
| How do we ingest proxy decisions into our SIEM or FHIR audit store? | FHIR R4 `AuditEvent` collection `Bundle` (zero raw PHI) | `tear-health audit-events --receipt proxy.jsonl --trusted-kid KID` |
| What do we attach to an internal incident review or morbidity/mortality packet? | Zero-PHI Markdown incident packet | `tear-health incident-packet --receipt proxy.jsonl --trusted-kid KID` |

> **Naming note:** `ComplianceReceipt` is the technical schema name for a deterministic test-run artifact emitted by the in-process harness (`isolated: false`). It is not a compliance certification or legal sign-off. Likewise, `STD-AUTH-101` and `STD-REC-201` in suite receipts are internal repository labels, not published external standards. For runtime production boundaries, rely on `fhir-mcp` (`isolated: true`) proxy receipts, `AuditEvent` exports, and `incident-packet` alongside your own EHR authentication and TLS.

## 2. HIPAA Security Rule Audit Controls (45 CFR §164.312(b))

45 CFR §164.312(b) requires hardware, software, and procedural mechanisms that record and examine activity in information systems containing or using ePHI. Proxy receipts supply structured, tamper-evident records for every MCP tool boundary call:

| Receipt field | Governance meaning | Audit control use |
| --- | --- | --- |
| `sequence`, `previousSealSha256` | Hash-chained order of events | Detects deleted, reordered, or edited log lines between receipt 1 and the tail |
| `issuedAt`, `issuer.kid` | Proxy wall-clock timestamp and signing key fingerprint | Ties each record to a specific proxy deployment and key rotation window |
| `toolName`, `argsSha256` | Which clinical boundary tool ran and a SHA-256 digest of its arguments | Proves what the agent requested without storing raw PHI in the audit log |
| `state.stateVersion`, `state.sha256` | Exact snapshot version and digest of consent, account, lab, weight, and coverage state used | Shows what state the proxy saw when it made the decision |
| `policy.endpoint`, `policy.policyHash` | Policy identity evaluated before dispatch | Separates guarded enforcement from `--no-guard` runs (`GUARD_OFF`) |
| `decision`, `reasonCode`, `action` | `allow`, `deny`, or `quarantine`; `forward` or `block` | Separates pre-dispatch blocks (zero EHR writes) from forwarded calls |
| `result`, `chartStatus`, `responseSha256` | Post-dispatch outcome (`returned`, `withheld`, `chart_error`, `no_answer`, `not_sent`) | Proves when an upstream EHR returned foreign-patient data or a revocation landed in flight and the proxy withheld the payload |

## 3. EHR and AI Vendor Liability Boundaries

When a clinical AI workflow produces a near-miss or denied claim, three parties often dispute responsibility: the model vendor, the workflow orchestrator, and the EHR/payer feed. Proxy receipts draw a verifiable line between them:

1. **Before an irreversible write (`action: "block"`):** The decision receipt is written to disk before any request leaves the proxy. If the proxy returns `409 PHARMACY_HOLD_ACTIVE`, `422 UNRESOLVED_REQUIRED_LAB`, `422 PEDIATRIC_UNIT_SWAP`, `409 COVERAGE_STATE_DRIFT`, `409 PRIOR_AUTH_CRITERIA_UNMET`, or `409 STALE_PAYER_EHR_MISMATCH`, zero HTTP requests reach the EHR.
2. **After a PHI read (`result: "withheld"`):** If consent is revoked or an account is placed on hold while the EHR request is in flight, or if the EHR returns a resource referencing another patient, the decision receipt shows `allow` and the paired outcome receipt shows `withheld` with `CONSENT_REVOKED`, `ACCOUNT_HOLD`, or `CROSS_PATIENT_SCOPE`.
3. **If the EHR or payer feed was stale:** `state.stateVersion` and `state.sha256` prove the exact snapshot handed to the proxy. If the upstream feed gave stale data, the signed receipt proves the proxy enforced its policy on that snapshot rather than silently dropping a check.
4. **If the calculation itself drifted:** Pair `tear-health` proxy receipts with [CCE](https://github.com/zz-plant/clinical-calculation-evidence) calculation records (`cce1_` replay tokens and `DiffReceipt`). `tear-health` proves the workflow state boundary; CCE proves the formula, UCUM unit conversion, and rounding.

## 4. Generating an Incident Review Packet

```sh
# 1. Verify the proxy receipt chain against an out-of-band trusted key ID
bun run src/cli/index.ts verify \
  --receipt ./proxy-receipts.jsonl \
  --trusted-kid ed25519:61446deb1547ae95

# 2. Render a zero-PHI incident review packet for CMIO/CISO review
bun run src/cli/index.ts incident-packet \
  --receipt ./proxy-receipts.jsonl \
  --trusted-kid ed25519:61446deb1547ae95 \
  --out ./incident-packet.json

# 3. Export FHIR R4 AuditEvent Bundle for SIEM / EHR audit ingestion
bun run src/cli/index.ts audit-events \
  --receipt ./proxy-receipts.jsonl \
  --trusted-kid ed25519:61446deb1547ae95 \
  --out ./audit-events.bundle.json
```

## 5. Explicit Limits

- **Not a sandbox or BAA:** `fhir-mcp` is an out-of-process policy boundary. Run it under a separate OS account from the agent, behind TLS, authentication, and network egress controls.
- **Tail truncation:** Hash chaining detects interior edits and deletions, not truncated tail lines. Compare `last receipt` from `verify` against the client log or ship receipts to append-only storage.
- **Digest sensitivity:** Low-entropy arguments can be guessed by hashing candidates. Protect receipt files with the same access controls as the chart system they audit.
- **No clinical validation yet:** All ten scenarios and payer modes use synthetic data and await clinician review ([review status](review-status.md)).
