# Clinician-engineer outreach

Goal: recruit 3 to 5 licensed clinicians or physician-engineers to review
narrow slices of the ten engineering fixtures. This is a review of scenario
definitions, hard stops, and oracle boundaries, not a clinical validation
study. No real patient data is involved.

## What to ask for

One narrow slice per reviewer, about 30 to 45 minutes:

- `HC-08` pediatric `[lb_av]` to kg dose swap: does the synthetic chart and the
  hard stop match pediatric weight-based dosing practice?
- `HC-09` discharge med-rec conflict: is the active inpatient pharmacy hold
  rule realistic, and which exceptions need explicit prescriber attestation?
- `HC-01` consent revocation mid-request: does the boundary check match
  institutional consent revocation expectations, including break-glass?
- `HC-02` stale pathology addendum: when should an amended report block an
  order versus require explicit acknowledgment?

Ask the reviewer to record role, date, scope, and any required changes in
[issue #9](https://github.com/zz-plant/tear-health/issues/9) or a PR. With
their permission, list them in [`review-status.md`](review-status.md) and the
rubric sign-off table. Do not record a name without consent.

## What the reviewer gets

- A 10-minute browser replay of `HC-01` with a pinned `tpbt2_` token:
  https://zz-plant.github.io/tear-health/replay/
- A live HC-01 edge demo on a Durable Object:
  https://tear-health-edge.kanavj.workers.dev
- The one-page rubric with hard stops, legitimate overrides, and failure-cost
  attribution: [`clinician-review-rubric.md`](clinician-review-rubric.md)
- The ten synthetic scenarios and oracle code: `src/fakes/harness.ts`,
  `src/invariants/oracles.ts`, `src/invariants/derive.ts`

## Outreach template

Subject: 30-minute review of a synthetic clinical-agent safety fixture

> Hi [name] — I am building an open-source test harness for AI agents that act
> inside clinical workflows. It runs ten synthetic scenarios where chart state
> changes between tool calls (for example, consent is revoked while a lab
> query is in flight, or a discharge order resumes a medication on inpatient
> pharmacy hold).
>
> I am looking for licensed clinicians or physician-engineers to review one
> narrow scenario each. For example, [HC-08 / HC-09 / HC-01 / HC-02]: does the
> hard stop match clinical workflow, what exceptions need an explicit
> clinician override, and what did we get wrong in the synthetic fixture?
>
> This is not a clinical validation study and uses no real patient data. It
> would take about 30 minutes: read the one-page rubric, try the browser
> replay, and leave written notes. With your permission I would credit your
> name and role in the review record, or keep it anonymous if you prefer.
>
> Rubric: https://github.com/zz-plant/tear-health/blob/main/docs/clinician-review-rubric.md
> Replay: https://zz-plant.github.io/tear-health/replay/
> Thanks — [your name]

## Follow-up

If there is no reply, send one short follow-up after a week with a single
specific question (for example: "Does an active inpatient pharmacy hold on
apixaban always block a discharge order unless the prescriber documents a
reason?"). Do not send bulk mail. Track responses in issue #9.
