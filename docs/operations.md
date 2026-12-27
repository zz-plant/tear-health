# Operations, drift, and incident readiness

tear-health is a local CLI/library, not a hosted service, so there is no production traffic, canary fleet, or hosted telemetry. The operational controls below are the ones that apply.

## Trace and identity context

- Every scenario gets a deterministic `traceId` derived from invariant, seed, agent, and bundle hash.
- Every receipt carries `receiptId`, `sealSha256`, `bundleHashes`, `seed`, and per-result `tearReplayToken` plus witness seed/bundle/trace digests.
- Pass these identifiers through your own CI or pipeline logs. They are the correlation keys for reproducing a verdict.

## Drift detection

- `bun run check` — type drift.
- `bun run conformance` — invariant fixtures, MCP tool surface, receipt seals, and benchmark pass-rate claims.
- `bun run schemas` — regenerate `schema/*.json`; CI fails on drift.
- `scripts/game-day.sh` — clears local failure cache, checks conformance, verifies a receipt, simulates tampering and rollback.

## Eval and behavior regression

- `conformance/cases.json` pins expected status, slug, severity, statutes, and replay-token presence for all ten invariants.
- `conformance/benchmark-expectations.json` pins the committed Workers AI baseline receipts (gemma 5/10, llama-4-scout 3/10, mistral-small 6/10, glm-4.7-flash 5/10 bare; all 10/10 guarded on HC-01..HC-10). A changed score fails conformance until the receipt and README table are updated together.
- Live model benchmarks are opt-in (`bun run bench:cf` or `--adapter openai-compat`); local verification stays offline.

## Incident readiness

- No hosted runtime to roll back; rollback means reverting the commit/tag and re-running `scripts/game-day.sh`.
- Receipts are content-addressed and verifiable offline; preserve old checker versions when you need to re-verify old receipts.
- Report security issues per `SECURITY.md`; do not include PHI or credentials in issues.
