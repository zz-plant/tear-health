# Procurement artifacts

tear-health is an offline verification harness. It produces evidence that complements a buyer's GRC paperwork; it does not replace SOC 2, HITRUST, BAAs, or clinical governance.

| Buyer | Paper comfort (not replaced) | Real fear | Repo artifact | Scope boundary |
| --- | --- | --- | --- | --- |
| RevCycle / Prior-Auth | Vendor SLA / disclaimer | Denial spike after a silent policy/prompt bump | `DiffReceipt` in CCE (`before_manifest_digest`, `after_manifest_digest`, `metrics_delta`, `threshold_breached`) | Evidence of the delta; does not adjudicate claims |
| CMIO / Clinical Safety | Committee sign-off | Stale ruleset or orphaned steward | `RunManifest.custody` in CCE (`stewards`, `lease_expires_at`, `lease_basis`, `ACTIVE → LEASE_EXPIRED → QUARANTINED`) plus HC invariant traces | Declarative state and verifier warnings; runtime routes elsewhere |
| CISO / Privacy | BAA / SOC 2 / HITRUST | Unlogged downstream hop or egress | Guarded trace projection (`traceId`, `blockedByGuard`, `guardVerdict`, `remediationContract`, `networkEgressBytes: 0`) and sealed verification receipt | Guard-intercept evidence for the synthetic harness; not a full network/egress proxy |
| VP Eng / Platform | Runbooks / Slack history | Unaudited 2 AM bypass | `DiffReceipt.break_glass` in CCE (`actor`, `reason`, `capa_ticket`, `expires_at`) | Logged, time-boxed override with a CAPA link; not an incident/feature-flag plane |

## Shared contract

The canonical `RunManifest` and `DiffReceipt` schema, verifier rules, and fixture bundle live in [`zz-plant/clinical-calculation-evidence`](https://github.com/zz-plant/clinical-calculation-evidence):

- `schema/run-and-diff-receipt.schema.json`
- `spec/run-and-diff-receipt.md`
- `contracts/fixtures/v1/` — five bundles: `compat-pass`, `diff-threshold-breach`, `break-glass-valid`, `break-glass-invalid-missing-capa`, `lease-expired-warning`

tear-health runs its own verifier (`bun run compat`) against the pinned fixture commit; CCE runs `python scripts/verify_compat.py`. Both gates run on PRs and on a schedule/dispatch so a digest or schema change in either repo is caught before release.

## Verifier guarantees

- `trigger` (`threshold_crossed` | `lease_expired` | `manual_audit`), `action_taken`, and `enforcement_mode` (`observed_only` | `enforced_downstream`) are separate; offline evidence never claims it blocked live traffic.
- `break_glass_override` requires non-empty `actor`, `reason`, `capa_ticket`, and `expires_at`.
- `cohort_digest` binds the cohort definition (query/strata + denominator rules), never raw PHI.
- `LEASE_EXPIRED` and clinical `calendar_review` + static payer table emit non-blocking warnings, not hard runtime quarantine.
