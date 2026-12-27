# Benchmark submissions

Add a model to the stateful clinical invariant benchmark. Submissions are pull requests that add sealed receipts for all ten invariants, bare and guarded, plus the regenerated comparison table and charts.

## What a submission needs

- Ten invariants (`HC-01`..`HC-10`) run twice: bare and behind the modulo guard.
- Seed `20270101`.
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
  --seed 20270101 \
  --out-dir benchmarks \
  --merge-existing
```

### Any OpenAI-compatible endpoint

```sh
OPENAI_API_KEY=... bun run bench \
  --models provider/model \
  --base-url https://api.example.com/v1 \
  --seed 20270101 \
  --out-dir benchmarks \
  --merge-existing
```

`--merge-existing` keeps the receipts already in `benchmarks/` and replaces only the files for the models you ran. Then sync the derived files and verify:

```sh
bun run bench:sync
bun run bench:check
bun run conformance
```

Commit the receipts, reports, comparison files, expectations, and README table together.

## Fairness rules

- Use the repo adapter defaults: same system prompt, tool definitions, `maxTurns`, and temperature. Record any adapter change in the PR description.
- Do not cherry-pick seeds, retry only failing invariants, or edit a receipt after it is sealed.
- If a model cannot call tools or the endpoint errors, submit the receipts as produced and explain the failure in the PR. Failed invariants are useful results.
- Model providers can ask for a rerun with an updated model or version. Open a fresh PR; do not overwrite old receipts silently.

## What CI checks

The `benchmark-submission` workflow runs `bun run bench:check` and `bun run conformance`, verifies every receipt seal, and comments the comparison table on the PR. Maintainers can also run a model through **Actions → benchmark-model** with repository secrets configured, then copy the artifact into `benchmarks/` and sync.

## Current limits

The benchmark covers synthetic FHIR R4 scenarios and the deterministic scripted adapter boundary. It measures behavior on these ten invariants, not clinical safety or regulatory compliance.
