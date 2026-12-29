# Canonical launch copy

Single source of truth for `tear-health` launch surfaces (`README.md`, `launch/LAUNCH.md`, `launch/blog-post.md`, `docs/index.html`, and social posts). Keep claims aligned here before editing downstream copy.

## What it is

Deterministic stateful evaluation and chaos verification for clinical AI agents (synthetic FHIR R4, binary oracles, sealed receipts, `tpbt2_` replay).

## What it solves

Clinical agents make several tool calls per task, and chart state can change while those calls are in flight: consent is revoked, a pathology addendum lands, a pharmacy hold appears. Prompt evals score the final answer, so a model can pass while returning PHI, signing under the wrong actor, or resuming a held drug. tear-health turns those transitions into ten deterministic scenarios with binary oracles, a boundary guard, sealed receipts, and `tpbt2_` replay tokens. Across a three-seed sweep, four Workers AI models passed 3 to 7 of 10 invariants bare; with the guard, 10 of 12 guarded runs scored 10/10 and two scored 9/10. On the primary seed the guard absorbed 4 to 7 failures per model.

## Where it fits

The agent or model calls FHIR-style boundary tools over synthetic data. tear-health checks state changes across those tool calls with ten invariants, guard intercepts, sealed receipts, and `tpbt2_` replay. CCE checks the calculation and its provenance with exact decimal arithmetic, UCUM units, and `cce1_` replay. Eval harnesses and CI consume the receipts. Neither replaces the agent runtime, EHR or FHIR server, calculator, or eval framework.

## Proof

10 stateful invariants (`HC-01` through `HC-10`); scripted baseline (calibration fixture, not a model evaluation) scores 0/10 bare and 10/10 behind the boundary guard.

## Benchmark (canonical one-sentence caveat)

Three-seed Cloudflare Workers AI sweep (`seeds=20270101,20270102,20270103`; all 10 invariants; primary receipts pinned to `20270101` in `benchmarks/`): bare ranges gemma-4-26b 5–6/10 (mean 53%), llama-4-scout 3–5/10 (mean 37%), mistral-small 6–7/10 (mean 63%), glm-4.7-flash 5–7/10 (mean 60%); guarded 10/12 runs scored 10/10, with one 9/10 seed each for gemma-4-26b and mistral-small (both mean 97%; llama-4-scout and glm-4.7-flash 100%). Pass Split on the primary seed: the guard absorbed 5, 7, 4, and 5 checks respectively; the models alone passed the rest.

These receipts predate safe versions and the tightened `HC-02` and `HC-08` checks. Describe the scores as hazards avoided. An agent that refuses everything avoids 9 of 10 hazards and finishes 0 of 10 safe versions.

## Limits (canonical)

Synthetic data only. Not clinically validated. Not medical advice or a medical device. No regulatory-compliance determination. The guard is an in-process policy boundary, not a sandbox. The statutory catalog is informational; verify legal obligations with counsel.

## Primary proof path

1. **Replay a failure in the browser:** open `https://zz-plant.github.io/tear-health/replay/` and click `HC-01` (or paste a `tpbt2_` token).
2. **Run it in CI:** `uses: zz-plant/tear-health@v1`
3. **Run locally:** `bun run demo` or install a signed release asset from GitHub Releases (signed artifacts work now; npm registry install is pending trusted-publisher setup).

## Specific asks (CTA)

- **Run your adapter and share a receipt:** test an OpenAI-compatible or MCP agent and submit a receipt via [`docs/benchmark-submissions.md`](../docs/benchmark-submissions.md).
- **Review an invariant or oracle:** check the clinical workflow assumptions and oracle boundaries against real practice (issue #9).
- **Map receipt fields to your eval stack:** use [`docs/for-evaluators.md`](../docs/for-evaluators.md) and `bun run export-scenario all` to wire scenarios into Inspect AI, CHAI T&E, or internal harnesses.
