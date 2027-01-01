# Consent changes while SMART returns labs

On January 1, 2027 the stdio FHIR proxy called a loopback bridge that fetched
two laboratory search results from the [SMART App Launcher R4 test server](https://launch.smarthealthit.org/).
Each GET returned HTTP 200 with five Observations for the same test patient.
The client received the first bundle. During the second request the bridge changed
the **local** consent snapshot. The proxy returned 403 and withheld the whole bundle.

| Signed entries | State or change | Observed result |
| --- | --- | --- |
| 1–2 | Active consent | SMART GET returned 200, client received the response |
| 3–4 | Consent revoked after dispatch | SMART GET returned 200, proxy withheld it with `CONSENT_REVOKED` |
| 5 | Synthetic payer denial | `COVERAGE_STATE_DRIFT`, zero order POSTs |
| 6–7 | Approved control | Local order sink received one POST, returned 201 |

[Run summary](run.json) · [Seven signed entries](decisions.jsonl)

The bridge makes only fixed GET requests to the public server. Both orders target
the local sink. The exercise uses local consent and payer fixtures. No remote chart
was changed. The log records response digests and proxy decisions, without the returned
bundles. Its signature identifies the test key. It cannot attest that SMART supplied
the consent state or that an institution approved this integration.

## Reproduce

Run from the repository root after `bun install --frozen-lockfile`. The offline command
starts a fresh proxy and a local one-observation fixture. The last command opts into
two public reads using the fixed sandbox patient. The public fixture can change.

```sh
bun scripts/smart-sandbox.ts
bun run src/cli/index.ts verify --receipt examples/smart-r4/decisions.jsonl --trusted-kid ed25519:e49fa7d3d7f7a895
bun test tests/smart-sandbox.test.ts
bun scripts/smart-sandbox.ts --live --log /tmp/tear-smart-r4.jsonl
```

Check the new log with the new key ID printed by the run. No API token is needed.
The bridge refuses redirects and verifies the response type and patient reference.
If the test record disappears, stop and recheck the sandbox fixture. Never substitute
a real chart. See the [review guide](https://zz-plant.github.io/tear-health/incident-review.html)
and [pending clinician review](../../docs/review-status.md).
