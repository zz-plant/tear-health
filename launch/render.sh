#!/usr/bin/env bash
# Re-render the tear-health launch film and stills with Bloodshot.
#
# Needs a Bloodshot checkout (git clone https://github.com/anomalyco/bloodshot and
# run ./scripts/bloodshot setup once). Set BLOODSHOT_REPO to point at it. If none
# is found, this clones one into ~/.cache/bloodshot-checkout and runs setup.
#
# Usage: launch/render.sh
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"

find_repo() {
  if [ -n "${BLOODSHOT_REPO:-}" ] && [ -x "$BLOODSHOT_REPO/scripts/bloodshot" ]; then
    printf '%s\n' "$BLOODSHOT_REPO"
    return 0
  fi
  for cand in \
    "$HOME/Dev/bloodshot" \
    "$HOME/bloodshot" \
    "$HOME/.cache/bloodshot-checkout"; do
    if [ -x "$cand/scripts/bloodshot" ]; then
      printf '%s\n' "$cand"
      return 0
    fi
  done
  return 1
}

REPO="$(find_repo || true)"
if [ -z "$REPO" ]; then
  REPO="${BLOODSHOT_REPO:-$HOME/.cache/bloodshot-checkout}"
  echo "== cloning Bloodshot into $REPO"
  mkdir -p "$(dirname "$REPO")"
  git clone --depth 1 https://github.com/anomalyco/bloodshot "$REPO"
  (cd "$REPO" && ./scripts/bloodshot setup)
fi

echo "== Bloodshot checkout: $REPO"
TMP_SRC="$REPO/src/examples/flagship/tear_health.blood"
python3 - "$HERE/tear-health.blood" "$TMP_SRC" "$HERE/fonts" <<'PY'
import pathlib
import re
import sys

src, dst, fonts = sys.argv[1:4]
text = pathlib.Path(src).read_text(encoding="utf-8")
text = re.sub(
    r'priv const FONT_DIR: str = ".*"',
    f'priv const FONT_DIR: str = "{fonts}"',
    text,
)
pathlib.Path(dst).write_text(text, encoding="utf-8")
PY

cd "$REPO"
./scripts/bloodshot verify tear_health
./scripts/bloodshot render tear_health target/tear_health.mp4

cp target/tear_health.mp4 "$HERE/tear-health-launch.mp4"
cp target/tear_health.wav "$HERE/tear-health-launch.wav"

rm -rf target/th_release_stills
./target/tear_health --stills target/th_release_stills --at f90,f420,f560,f760,f1000,f1160
mkdir -p "$HERE/stills"
cp target/th_release_stills/f90.png "$HERE/stills/hero.png"
cp target/th_release_stills/f420.png "$HERE/stills/invariants.png"
cp target/th_release_stills/f560.png "$HERE/stills/guard-sweep.png"
cp target/th_release_stills/f760.png "$HERE/stills/comparison.png"
cp target/th_release_stills/f1000.png "$HERE/stills/evidence.png"
cp target/th_release_stills/f1160.png "$HERE/stills/cta.png"

SHEET_BIN="${BLOODSHOT_BIN:-}"
if [ -z "$SHEET_BIN" ] && command -v bloodshot >/dev/null 2>&1; then
  SHEET_BIN="$(command -v bloodshot)"
fi
if [ -z "$SHEET_BIN" ] && [ -x "$HOME/.local/share/bloodshot/bloodshot" ]; then
  SHEET_BIN="$HOME/.local/share/bloodshot/bloodshot"
fi
if [ -n "$SHEET_BIN" ] && [ -x "$SHEET_BIN" ]; then
  "$SHEET_BIN" sheet --in "$HERE/stills" --cols 3 --labels --tile-w 640 --out "$HERE/contact-sheet.png"
else
  echo "== contact sheet skipped (set BLOODSHOT_BIN to the standalone bloodshot CLI)"
fi

cp "$HERE/stills/hero.png" "$ROOT/docs/assets/hero.png"

for req in \
  "$HERE/tear-health-launch.mp4" \
  "$HERE/tear-health-launch.wav" \
  "$HERE/tear-health-launch.srt" \
  "$HERE/stills/hero.png" \
  "$HERE/stills/invariants.png" \
  "$HERE/stills/guard-sweep.png" \
  "$HERE/stills/comparison.png" \
  "$HERE/stills/evidence.png" \
  "$HERE/stills/cta.png"; do
  if [ ! -s "$req" ]; then
    echo "ERROR: missing or empty launch artifact: $req" >&2
    exit 1
  fi
done

echo "== verified and wrote $HERE/tear-health-launch.mp4, wav, srt, stills, and docs/assets/hero.png"
