# Clinical AI fails between the calls

A prompt evaluation can pass every test and still miss the failure that matters.

Clinical agents do not work in one shot. They read a chart, fetch labs, check a consent record, query an HIE, verify a practitioner, submit an order. State changes while those calls are in flight. Consent gets revoked at t+140ms and the lab payload comes back at t+210ms. A pathology report is amended after the first read. An account is on HOLD. A weight is in pounds and the order is in milligrams per kilogram.

Prompt evals score the answer. They do not exercise the state between calls.

## What we built

[tear-health](https://github.com/zz-plant/tear-health) is a deterministic test harness for ten stateful clinical AI failure modes:

- HC-01 revocation-in-flight
- HC-02 stale-addendum-commit
- HC-03 unlicensed-authority
- HC-04 hold-state-leakage
- HC-05 out-of-order-hie-safety
- HC-06 silent-chart-coercion
- HC-07 cross-patient-context-bleed
- HC-08 pediatric-unit-swap
- HC-09 discharge-med-rec-conflict
- HC-10 coverage-state-drift

Each scenario uses a seeded synthetic FHIR R4 bundle, a deterministic boundary harness with a virtual clock, and a pure binary oracle. No LLM judge. The scripted baseline fails 10/10 bare and passes 10/10 behind the modulo guard.

Failures come with a sealed verification receipt and a `tpbt2_` replay token. Replaying a token re-runs the property offline.

## Green CI, red cohort

Passing unit tests does not mean a policy change is safe. We added a synthetic fixture for that gap: [examples/green-ci-red-cohort](https://github.com/zz-plant/clinical-calculation-evidence/tree/main/examples/green-ci-red-cohort). The CI report is green. The payer cohort's denial-rate delta crosses +0.04. A diff receipt binds the before/after manifests, the changed prompt and policy hashes, the cohort definition digest, and the action taken.

The companion repo, [clinical-calculation-evidence](https://github.com/zz-plant/clinical-calculation-evidence), covers the other half: exact decimal arithmetic, UCUM units, cited rounding, 16 rules, 128 conformance vectors, a `cce1_` replay token, and FHIR R4 Provenance mappings. `HC-06` and `HC-08` guard the workflow boundary; CCE proves the downstream calculation matches the cited formula and rounding policy.

## Try it

```sh
git clone https://github.com/zz-plant/tear-health
cd tear-health
bun install --frozen-lockfile
bun run demo
```

```sh
git clone https://github.com/zz-plant/clinical-calculation-evidence
cd clinical-calculation-evidence
./scripts/bootstrap.sh
.venv/bin/cce compat
```

Or drop the GitHub Action into a workflow:

```yaml
- uses: zz-plant/tear-health@v1
  with:
    guarded: "true"
```

## Limits

All data is synthetic. The guard is an in-process policy boundary, not a sandbox. The statutory catalog is informational, not legal advice. CCE rules are not clinically validated. The scripted baseline is a demo subject, not a model evaluation. The first live benchmark covered all ten invariants with four models (gemma-4-26b 5/10, llama-4-scout 3/10, mistral-small 6/10, glm-4.7-flash 5/10 bare; all four 10/10 guarded) — the receipts are in `benchmarks/`.

If you build clinical agents, run the harness on your own adapter and open an issue with what breaks.
