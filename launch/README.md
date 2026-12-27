# Launch film

`tear-health-launch.mp4` is a 20-second native Bloodshot film rendered from `tear-health.blood`.

## Re-render

```sh
./launch/render.sh
```

The script finds a Bloodshot checkout (`BLOODSHOT_REPO`, `~/Dev/bloodshot`, `~/bloodshot`, or `~/.cache/bloodshot-checkout`). If none exists it clones `anomalyco/bloodshot` into `~/.cache/bloodshot-checkout` and runs `./scripts/bloodshot setup`. It rewrites `FONT_DIR` in a temporary copy of the film, verifies, renders the MP4 and WAV, regenerates the six stills, and builds the contact sheet when the standalone `bloodshot` CLI is available (`BLOODSHOT_BIN` overrides).

Provenance for the checked-in render: Bloodshot 0.1.1 standalone CLI for the contact sheet, Bloodshot checkout `848f08d` for project commands, pinned Blood `0.0.23`, rendered on macOS arm64.

## Manual render

```sh
cp tear-health.blood /path/to/bloodshot/src/examples/flagship/
# Update FONT_DIR in the copied source if the repository moved.
cd /path/to/bloodshot
./scripts/bloodshot verify tear_health
./scripts/bloodshot render tear_health target/tear_health.mp4
./target/tear_health --stills target/th_stills --at f90,f420,f560,f760,f1000,f1160
```

The film sources (`tear-health.blood` and `tear-health-vertical.blood`) have been updated to match the cool clinical-form palette in `docs/assets/site.css` and versionless, current-limit copy. Re-run `./launch/render.sh` (16:9) and `./launch/render-vertical.sh` (9:16) on a machine with Bloodshot installed to regenerate the rendered `.mp4`, `.wav`, stills, contact sheets, and `docs/assets/hero.png` so checked-in binaries match the updated sources.

The checked-in sources use the SIL OFL faces in `fonts/` and have a placeholder `FONT_DIR`; `render.sh` and `render-vertical.sh` rewrite that line to the active checkout path and fail fast if any claimed artifact (`mp4`, `wav`, `srt`, or any of the six stills) is missing.

## Checks

- `bloodshot verify tear_health`: **CLEAN**, 1200 frames, 0 findings (contrast, motion, pad, overflow, overlap, clipping, text jitter).
- `bloodshot qa --frames ... --fps 60 --audio ... --strict-small-patch`: **passed**.
  - Picture: 0 flash violations, peak general flash rate 2/s, 0 black frames. Five frozen-span advisory warnings mark the intentional holds.
  - Audio: −20.02 LUFS, −2.07 dBTP, 0 clicks, 0 clipped samples, stereo correlation 0.95.
- Decoded file: 1920×1080, 60 fps, 1200 frames, 20.0 s, H.264 video and stereo 48 kHz AAC audio.

## Structure

| Frames | Time | Scene |
| --- | --- | --- |
| 0–199 | 0–3.33 s | Paper hook: "Clinical AI fails between the calls." / "Test the state." |
| 200–499 | 3.33–8.33 s | Dark ledger of HC-01 through HC-10 |
| 500–839 | 8.33–14.0 s | Split comparison, 0/10 vs 10/10, with a guard sweep across ten nodes |
| 840–1079 | 14.0–18.0 s | Paper evidence page: receipts, witnesses, synthetic data, seal stamp |
| 1080–1199 | 18.0–20.0 s | Dark CTA: repo link and commands |

Hard cuts are declared at frames 200, 500, 840, and 1080. Sound is sparse and cued to the scene changes, row arrivals, node flips, and the final chord.

## Copy rules

- Keep claims concrete and numeric. Name the invariant, the command, or the receipt field.
- Avoid the AI-writing tics: "not X, it's Y" reframing, transformation chains, "Ultimately," slogan triads, bold-term coinages, and restating the same point twice.
- Keep the disclaimers: synthetic data only, guard is an in-process policy boundary, statutory catalog is informational, scripted baseline is not a model evaluation.
- When the film copy changes, update `tear-health.blood`, `tear-health-launch.srt`, `LAUNCH.md`, and re-render.
