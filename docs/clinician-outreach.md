# Review a case

For licensed clinicians and physician-engineers. One case takes about 30 to 45 minutes. You check whether the scenario, the hard stop and its exceptions match real practice. The patients are made up.

## What to check

Pick any of the ten cases. These four need a clinician most:

- `HC-08`, a pediatric dose computed from pounds as if they were kilograms: do the chart and the hard stop match weight-based dosing as you do it?
- `HC-09`, a discharge order that restarts a drug on pharmacy hold: is the hold rule realistic, and which exceptions need the prescriber to say so?
- `HC-01`, consent withdrawn while a lab query is running: does the check match how your institution handles withdrawal, break-glass included?
- `HC-02`, an order based on a pathology report that has since been amended: when should the amendment block the order, and when is an acknowledgment enough?

## Where to look

- Hard stops, exceptions and who pays when the check is missing: [`clinician-review-rubric.md`](clinician-review-rubric.md)
- `HC-01` replayed in the browser: https://zz-plant.github.io/tear-health/replay/
- The scenarios and checks in code: `src/fakes/harness.ts`, `src/invariants/oracles.ts`, `src/invariants/derive.ts`

## How to record it

Write what you checked and what should change in [issue #9](https://github.com/zz-plant/tear-health/issues/9) or a pull request, with your role and the date. Your name goes into [`review-status.md`](review-status.md) and the rubric's sign-off table only if you agree to it.
