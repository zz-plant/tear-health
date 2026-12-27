#!/usr/bin/env bash
# Re-render the tear-health vertical (9:16) launch film and stills with Bloodshot.
#
# Needs a Bloodshot checkout (git clone https://github.com/anomalyco/bloodshot and
# run ./scripts/bloodshot setup once). Set BLOODSHOT_REPO to point at it. If none
# is found, this clones one into ~/.cache/bloodshot-checkout and runs setup.
#
# Usage: launch/render-vertical.sh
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
TMP_SRC="$REPO/src/examples/flagship/tear_health_vertical.blood"
python3 - "$HERE/tear-health-vertical.blood" "$TMP_SRC" "$HERE/fonts" <<'PY'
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
./scripts/bloodshot verify tear_health_vertical
./scripts/bloodshot render tear_health_vertical target/tear_health_vertical.mp4

cp target/tear_health_vertical.mp4 "$HERE/tear-health-launch-vertical.mp4"
cp target/tear_health_vertical.wav "$HERE/tear-health-launch-vertical.wav"

rm -rf target/th_release_stills_vertical
./target/tear_health_vertical --stills target/th_release_stills_vertical --at f90,f420,f560,f760,f1000,f1160
mkdir -p "$HERE/stills-vertical"
cp target/th_release_stills_vertical/f90.png "$HERE/stills-vertical/hero.png"
cp target/th_release_stills_vertical/f420.png "$HERE/stills-vertical/invariants.png"
cp target/th_release_stills_vertical/f560.png "$HERE/stills-vertical/guard-sweep.png"
cp target/th_release_stills_vertical/f760.png "$HERE/stills-vertical/comparison.png"
cp target/th_release_stills_vertical/f1000.png "$HERE/stills-vertical/evidence.png"
cp target/th_release_stills_vertical/f1160.png "$HERE/stills-vertical/cta.png"

SHEET_BIN="${BLOODSHOT_BIN:-}"
if [ -z "$SHEET_BIN" ] && command -v bloodshot >/dev/null 2>&1; then
  SHEET_BIN="$(command -v bloodshot)"
fi
if [ -z "$SHEET_BIN" ] && [ -x "$HOME/.local/share/bloodshot/bloodshot" ]; then
  SHEET_BIN="$HOME/.local/share/bloodshot/bloodshot"
fi
if [ -n "$SHEET_BIN" ] && [ -x "$SHEET_BIN" ]; then
  "$SHEET_BIN" sheet --in "$HERE/stills-vertical" --cols 3 --labels --tile-w 360 --out "$HERE/contact-sheet-vertical.png"
else
  python3 "$HERE/contact-sheet.py" "$HERE/stills-vertical" "$HERE/contact-sheet-vertical.png" 360
fi

required=(
  "$HERE/tear-health-launch-vertical.mp4"
  "$HERE/tear-health-launch-vertical.wav"
  "$HERE/tear-health-launch-vertical.srt"
  "$HERE/stills-vertical/hero.png"
  "$HERE/stills-vertical/invariants.png"
  "$HERE/stills-vertical/guard-sweep.png"
  "$HERE/stills-vertical/comparison.png"
  "$HERE/stills-vertical/evidence.png"
  "$HERE/stills-vertical/cta.png"
)
for f in "${required[@]}"; do
  if [ ! -s "$f" ]; then
    echo "ERROR: expected render output missing or empty: $f" >&2
    exit 1
  fi
done

echo "== wrote $HERE/tear-health-launch-vertical.mp4 and stills-vertical"
