#!/usr/bin/env bash
# Reruns the four published Workers AI models on the account that ran them.
#   scripts/rerun-models.sh pilot   one model, one seed, then stop
#   scripts/rerun-models.sh full 1  four models, one seed, bare and guarded
#   scripts/rerun-models.sh full 3  the same on three seeds
# The runs go side by side, so three seeds take about as long as one.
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

# model, dollars per million tokens in/out, spend limit in dollars, seeds, folder.
# Prices are from Cloudflare's Workers AI page on December 29, 2026.
# The pilot limit plus the four full limits total 1.90 dollars.
run() {
  mkdir -p "$5"
  bun run scripts/bench.ts --provider cloudflare --gateway default \
    --models "$1" --usd-per-million "$2" --max-usd "$3" --seeds "$4" --out-dir "$5" --parallel \
    > "$5/run.log" 2> "$5/progress.log"
}

status=0
case "${1:-}" in
  pilot)
    run @cf/google/gemma-4-26b-a4b-it 0.10/0.30 0.15 20270101 rerun/pilot || status=1
    ;;
  full)
    case "${2:-}" in
      1) seeds=20270101 ;;
      3) seeds=20270101,20270102,20270103 ;;
      *) echo "usage: scripts/rerun-models.sh full 1|3"; exit 2 ;;
    esac
    run @cf/google/gemma-4-26b-a4b-it 0.10/0.30 0.35 "$seeds" rerun/gemma &
    gemma=$!
    run @cf/meta/llama-4-scout-17b-16e-instruct 0.27/0.85 0.50 "$seeds" rerun/llama &
    llama=$!
    run @cf/mistralai/mistral-small-3.1-24b-instruct 0.351/0.555 0.55 "$seeds" rerun/mistral &
    mistral=$!
    run @cf/zai-org/glm-4.7-flash 0.0605/0.40 0.35 "$seeds" rerun/glm &
    glm=$!
    wait "$gemma" || status=1
    wait "$llama" || status=1
    wait "$mistral" || status=1
    wait "$glm" || status=1
    ;;
  *)
    echo "usage: scripts/rerun-models.sh pilot | full 1 | full 3"
    exit 2
    ;;
esac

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
