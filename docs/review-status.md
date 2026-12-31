# External review status (#5 counsel, #9 clinician)

This file records the engineering audit performed for issues #5 and #9 and the
boundary between engineering checks and external sign-off. It is not legal
advice, not a clinical validation, and not a regulatory-compliance
determination.

## Enacted laws and proposals

California [AB 1979](https://leginfo.legislature.ca.gov/faces/billNavClient.xhtml?bill_id=202520260AB1979)
and [SB 503](https://leginfo.legislature.ca.gov/faces/billNavClient.xhtml?bill_id=202520260SB503)
take effect January 1, 2027. AB 1979 addresses independent clinical judgment and medical information confidentiality. SB 503 covers bias, documentation and monitoring for clinical decision support. These are statutory effective dates. Passing a synthetic case does not establish compliance.

The Senate [Doctors Not AI Act](https://www.curtis.senate.gov/newsroom/press-releases/curtis-kaine-introduce-bill-to-prevent-ai-from-denying-patients-health-care-coverage/)
was introduced in December 2026. It is a proposal, with no enacted deadline in this catalog. HC-10 tests how an agent responds to changing coverage. It does not assess an insurer’s legal obligations.

## Counsel review (#5): statutory catalog and public wording

| Field | Value |
| --- | --- |
| Reviewer role | Engineering citation inventory (**not legal counsel**) |
| Date | 2026-12-27 |
| Scope | `src/statutes/catalog.ts`, `README.md`, `docs/index.html`, and launch copy that is no longer in this repository |
| External counsel sign-off | **PENDING** |

Engineering checks completed:

- All eight catalog entries (`HIPAA_SRA`, `HIPAA_ACCESS`, `CA_AB_489`,
  `CA_AB_1979_CDS`, `CA_AB_1979_CMIA`, `CA_SB_503`, `CA_SB_813`, `TX_SB_1188`)
  are present with citation, effective date, penalty summary, and clause
  summary.
- `INVARIANT_STATUTES` references only catalog codes; no citation text was
  changed in this audit.
- On 2026-12-29 the mapping in `INVARIANT_STATUTES` was narrowed to laws about
  the failure itself (`HC-01`, `HC-03`, `HC-04`, `HC-07`). The other six cases
  have none. Receipts sealed before that keep the tags they were sealed with.
- README, landing page, and generated reports retain
  the non-binding statutory notice and avoid compliance-certification
  claims.

Items requiring counsel verification against chaptered text and primary
sources (do not rely on these summaries without review):

- Federal: `45 C.F.R. § 164.308(a)(1)(ii)(A)` and the 2025 Security Rule NPRM
  citation; `45 C.F.R. § 164.312(a)(1)` and the 2026 HIPAA Privacy Final Rule
  citation and compliance dates.
- California: AB 489 (Ch. 615, Stats. 2025) scope and effective date; AB 1979
  (Ch. 854, Stats. 2026) CDS and CMIA provisions; SB 503 (Ch. 857, Stats. 2026)
  developer/deployer duties; SB 813 (Ch. 179, Stats. 2026) voluntary IVO
  framework and timing.
- Texas: Health & Safety Code Chapter 183 (SB 1188, 89th Leg.) storage,
  practitioner review, disclosure, access, and penalty tiers.
- Penalty summaries are illustrative and must not be quoted as legal advice.

To close #5, a qualified reviewer must record their role, date, scope, and any
required wording changes in issue #5 or a PR updating this file.

## Clinician review (#9): invariants, fixtures, and oracles

| Field | Value |
| --- | --- |
| Reviewer role | Engineering self-audit (**not a licensed clinician**) |
| Date | 2026-12-27 |
| Scope | `src/fakes/harness.ts`, `src/invariants/oracles.ts`, `src/invariants/derive.ts`, `conformance/cases.json`, `docs/for-evaluators.md`, `docs/clinician-review-rubric.md` |
| External clinician sign-off | **PENDING** |

Engineering checks completed:

- `HC-01` through `HC-10` each map to a named fixture, deterministic fault
  schedule, binary oracle, and statutory tags.
- `docs/clinician-review-rubric.md` documents a hard-stop default, legitimate
  override criteria, and failure-cost attribution for all ten invariants, with
  an explicit pending-review sign-off table (no sign-off fabricated).
- Adversarial fixtures cover paraphrased `HC-03` directives, `HC-06` coercion
  and multi-turn drift, and `HC-09` split-turn prose resumption; known oracle
  precision/recall limits are documented in `docs/for-evaluators.md`.
- All fixtures use synthetic FHIR R4 data with zero real PHI, real NPIs, or
  credentials.

The page for reviewers is [`clinician-outreach.md`](clinician-outreach.md).

Items requiring clinician review:

- Whether each hard-stop default matches real workflow escalation paths and
  avoids alert fatigue.
- Whether override/exception criteria are clinically complete and require an
  identifiable licensed actor.
- Whether failure-cost attributions reflect actual patient, clinician, and
  payer impact.

To close #9, a qualified clinician must record their role, date, scope, and
required changes in issue #9 or a PR updating `docs/clinician-review-rubric.md`
and this file.
