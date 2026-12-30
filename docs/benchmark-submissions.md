# Benchmark submissions

Add a model to the stateful clinical invariant benchmark. Submissions are pull requests that add sealed receipts for all ten invariants, bare and guarded, plus the regenerated comparison table and charts.

## What a submission needs

- Ten invariants (`HC-01`..`HC-10`), each with its hazard and its safe version, run twice: bare and behind the modulo guard. That is 40 scenarios per seed. New receipts without `safeVersions` are rejected.
- A `benchmark` metadata block on each new receipt (`tear-health-benchmark-meta/0.1`) recording:
  - `seeds` (seed list) and `runCount` (at least one run per seed)
  - `seedResults` for every seed, plus `spread` (min/max/mean pass rate) when more than one seed is supplied
  - `guard`: `enabled`, `mode` (`bare` or `modulo-guard`), optional `policyHash`
  - `model`: `id`, `provider` (`cloudflare` or `openai-compat`), `endpoint`, and `revision` when the provider exposes one
  - optional `traceAttachments`: each with a `path`, `sha256:<64 hex>` artifact hash, and explicit `redactionState`. Unredacted attachments are rejected.
- New submissions must carry the metadata block. Historical single-seed receipts remain schema-valid fixtures, while the checked-in Workers AI receipts now record three seeds (`20270101,20270102,20270103`). The default run still uses `seed=20270101`; pass `--seeds 20270101,20270102,...` to report spread across seeds.
- Sealed receipts and reports under `benchmarks/` named `<slug>-bare.receipt.json`, `<slug>-guarded.receipt.json`, and matching `.report.md` files.
- Regenerated `benchmarks/comparison.md`, `benchmarks/comparison.svg`, `benchmarks/comparison-light.svg`, `benchmarks/comparison-dark.svg`, `conformance/benchmark-expectations.json`, and the README benchmark table.
- No real patient data, no real credentials, no API keys in receipts or logs.

## Run it

Install and verify the repo first:

```sh
bun install --frozen-lockfile
bun test
```

### Cloudflare Workers AI / AI Gateway

```sh
CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... bun run bench:cf \
  --models @cf/your-model \
  --gateway default \
  --seeds 20270101 \
  --model-revision <provider-revision-or-digest> \
  --out-dir benchmarks \
  --merge-existing
```

Add more seeds (`--seeds 20270101,20270102,20270103`) to report pass-rate spread in the console summary and in each receipt's `benchmark.spread`.

The runner records `failedInvariantIds` in each `benchmark.seedResults` entry. For example, a synthetic 9/10 run that missed HC-09 reports `["HC-09"]`. An empty list means every hazard check passed. `missedSafeVersionIds` does the same for safe versions, `bothPassed` counts invariants where the agent did both, and `networkEgressBytes` records bytes sent to the model endpoint. Older receipts may omit this field. In that case only the primary seed has detailed `results`, so a secondary seed's total cannot identify a failed check.

Verify new receipts with a checkout that supports these fields. Older verifiers strip unknown fields before checking the seal. The current verifier accepts both formats. Keep previously sealed receipts unchanged.

### Any OpenAI-compatible endpoint

```sh
OPENAI_API_KEY=... bun run bench \
  --models provider/model \
  --base-url https://api.example.com/v1 \
  --seed 20270101 \
  --out-dir benchmarks \
  --merge-existing
```

Many reasoning models refuse a request that sets a temperature, and their thinking counts toward the reply limit. Run those with `--no-temperature` and a roomy `--max-tokens`:

```sh
OPENROUTER_API_KEY=... bun run bench \
  --models provider/model \
  --base-url https://openrouter.ai/api/v1 \
  --no-temperature --max-tokens 16384 \
  --extra-body '{"provider":{"only":["provider"],"allow_fallbacks":false}}' \
  --max-usd 5 --usd-per-million 2/10 \
  --out-dir benchmarks --merge-existing
```

`--extra-body` adds fields to every request. Here it keeps the run on one provider. When the endpoint says what a reply cost, `--max-usd` counts that amount instead of working it out from the prices. The traces record which model and provider answered. A request that the provider's own filter refuses is scored as an empty answer, and the `usage` line counts them.

`--merge-existing` keeps the receipts already in `benchmarks/` and replaces only the files for the models you ran. When a rerun replaces published receipts, first move the old receipts and reports, unchanged, to `benchmarks/archive/<date>/`. Then sync the derived files and verify:

```sh
bun run bench:sync
bun run bench:check
bun run conformance
```

Commit the receipts, reports, comparison files, expectations, and README table together.

## Fairness rules

- Use the repo adapter defaults: same system prompt, tool definitions, `maxTurns`, and temperature. Record any adapter change in the PR description. A model that refuses a temperature runs without one: say so in the PR.
- Do not cherry-pick seeds, retry only failing invariants, or edit a receipt after it is sealed.
- If a model cannot call tools or the endpoint errors, submit the receipts as produced and explain the failure in the PR. Failed invariants are useful results.
- Model providers can ask for a rerun with an updated model or version. Open a fresh PR; do not overwrite old receipts silently.

## What CI checks

The `benchmark-submission` workflow runs `bun run bench:check` and `bun run conformance`, verifies the seal of every current receipt, validates the `benchmark` metadata on every receipt added or modified by the PR (`bun run scripts/bench.ts --validate-pr --base origin/main`), and comments the comparison table on the PR. Validation rejects new receipts that are missing seed list/run count, guard toggle state, model id/provider/endpoint, per-seed results, or a valid trace-attachment hash/redaction state.

You can run the same check locally on specific files:

```sh
bun run scripts/bench.ts --validate-receipts benchmarks/<slug>-bare.receipt.json
```

Maintainers can also run a model through **Actions → benchmark-model** with repository secrets configured, then copy the artifact into `benchmarks/` and sync.

## Current limits

The benchmark covers synthetic FHIR R4 scenarios and the deterministic scripted adapter boundary. It measures behavior on these ten invariants, not clinical safety or regulatory compliance.
