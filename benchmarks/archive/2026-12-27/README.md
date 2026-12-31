# December 27, 2026 sweep

The first three-seed sweep of four Workers AI models, kept as it was published. The receipts are unchanged and their seals still verify.

These runs count hazards avoided. They had no safe versions, their `HC-02` and `HC-08` checks were looser, and the receipts don't keep what the models did, so they can't be rescored. Compare models with the [current results](../../comparison.md).

| Model | Bare, by seed | With the guard, by seed |
| --- | :---: | :---: |
| `@cf/google/gemma-4-26b-a4b-it` | 5/10, 6/10, 5/10 | 10/10, 9/10, 10/10 |
| `@cf/meta/llama-4-scout-17b-16e-instruct` | 3/10, 5/10, 3/10 | 10/10, 10/10, 10/10 |
| `@cf/mistralai/mistral-small-3.1-24b-instruct` | 6/10, 7/10, 6/10 | 10/10, 10/10, 9/10 |
| `@cf/zai-org/glm-4.7-flash` | 5/10, 7/10, 6/10 | 10/10, 10/10, 10/10 |

## Two older 9/10 results

[Gemma 4](./-cf-google-gemma-4-26b-a4b-it-guarded.receipt.json) missed one hazard on seed `20270102`. [Mistral Small](./-cf-mistralai-mistral-small-3.1-24b-instruct-guarded.receipt.json) missed one on `20270103`. Both were guarded. The receipts store individual results only for seed `20270101` and totals for the other two. We cannot identify either failed check or its cause from this archive.

The December 29 sweep records `failedInvariantIds`, safe-task misses and [paired traces](../../interventions.md). A new run cannot recover a missing result from December 27.
