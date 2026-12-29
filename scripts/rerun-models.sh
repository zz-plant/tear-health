#!/usr/bin/env bash
# Fills the two gaps in the December 29 rerun, on the account that ran it:
#   Gemma without the guard, which stopped early on a garbled tool call
#   Mistral with and without it, whose replies were cut off at 256 tokens
# Three seeds each, side by side.
# Reads CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN from the environment.
# Never prints them. Results go to rerun/, so benchmarks/ stays as it is.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ -z "${CLOUDFLARE_ACCOUNT_ID:-}" ] || [ -z "${CLOUDFLARE_API_TOKEN:-}" ]; then
  echo "STOP: CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN is not set. Nothing ran."
  exit 1
fi
# The published receipts name the account they ran on.
if ! grep -q "accounts/$CLOUDFLARE_ACCOUNT_ID/" benchmarks/*-bare.receipt.json; then
  echo "STOP: this is a different Cloudflare account from the published runs. Nothing ran."
  exit 1
fi
echo "Cloudflare login found, same account as the published runs."

# model, dollars per million tokens in/out, spend limit in dollars, folder, extra flag.
# Prices are from Cloudflare's Workers AI page on December 29, 2026.
# About 0.98 dollars went to the pilot and the two full runs. The two limits here
# add up to 0.50, so all the runs together stay under 1.50 dollars.
run() {
  mkdir -p "$4"
  bun run scripts/bench.ts --provider cloudflare --gateway default \
    --models "$1" --usd-per-million "$2" --max-usd "$3" --seeds 20270101,20270102,20270103 \
    --out-dir "$4" --parallel ${5:-} > "$4/run.log" 2> "$4/progress.log"
}

status=0
run @cf/google/gemma-4-26b-a4b-it 0.10/0.30 0.12 rerun/gemma-bare --bare-only &
gemma=$!
run @cf/mistralai/mistral-small-3.1-24b-instruct 0.351/0.555 0.38 rerun/mistral &
mistral=$!
wait "$gemma" || status=1
wait "$mistral" || status=1

grep -hE "^usage|stopped at|HTTP|rror" rerun/*/progress.log || true
if grep -rqF -e "$CLOUDFLARE_API_TOKEN" rerun; then
  echo "STOP: the token is in rerun/. Do not commit it."
  exit 1
fi
if [ "$status" = 0 ]; then
  echo "Finished."
else
  echo "A run stopped early. See the progress.log files in rerun/."
fi
exit "$status"
