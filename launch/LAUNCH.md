# tear-health launch kit

Canonical claims, limits, and benchmark wording live in [`copy.md`](copy.md).

The film sources `tear-health.blood` (16:9) and `tear-health-vertical.blood` (9:16) are aligned to the cool clinical-form palette in `docs/assets/site.css` and use versionless, current-limit copy. Both sources pass `bloodshot verify` with 0 findings across 1200 frames. Re-run `./launch/render.sh` and `./launch/render-vertical.sh` on a machine with Bloodshot installed to regenerate the MP4/WAV, stills, contact sheets, and `docs/assets/hero.png` from those sources.

## Primary proof path

1. **Watch the 20-second film:** `tear-health-launch.mp4` (with `tear-health-launch.srt` captions).
2. **Replay a failure in the browser:** open [zz-plant.github.io/tear-health/replay](https://zz-plant.github.io/tear-health/replay/) and click `HC-01`, or paste this pinned token:
   `tpbt2_VFBCVAIAOgsAsEm2ZQYBAgEbdGVhci1oZWFsdGguSEMtMDEudW5ndWFyZGVkAxCfz9r4BAGICKx_hvps-wwBAQDAhD0AAQAAAZvl1ao`
3. **Run it in CI:** add `uses: zz-plant/tear-health@v1` (`guarded: "true"`).
4. **Run locally:** `bun run demo` or install a signed release asset from GitHub Releases (signed artifacts work now; npm registry install is pending trusted-publisher setup).

## Files

| File | What it is |
| --- | --- |
| `copy.md` | Canonical facts block, benchmark caveat, limits, and CTA |
| `tear-health-launch.mp4` | 20 s, 1080p60, H.264 + AAC (re-render via `render.sh` after source updates) |
| `tear-health-launch.wav` | 20 s audio master, -20.0 LUFS, -2.1 dBTP |
| `tear-health-launch.srt` | Sidecar captions matching the 5-scene timeline |
| `tear-health.blood` | 16:9 film source (aligned to `docs/assets/site.css` tokens) |
| `render.sh` | Reproducible 16:9 render script with fail-fast artifact checks |
| `tear-health-vertical.blood` | 9:16 vertical film source (aligned to `docs/assets/site.css` tokens) |
| `tear-health-launch-vertical.srt` | Sidecar captions for the 9:16 vertical cut |
| `render-vertical.sh` | Reproducible 9:16 render script with fail-fast artifact checks |
| `tear-health-launch-vertical.mp4` | 20 s, 1080x1920 @ 60fps vertical cut |
| `tear-health-launch-vertical.wav` | 20 s vertical cut audio master |
| `tear-health-launch-vertical.srt` | Sidecar captions for the 9:16 vertical cut |
| `stills/` | Six 1920x1080 frames: hero, invariants, guard-sweep, comparison, evidence, cta |
| `stills-vertical/` | Six 1080x1920 frames from the vertical cut |
| `contact-sheet.png` | Six-frame horizontal overview |
| `contact-sheet-vertical.png` | Six-frame vertical overview |
| `contact-sheet.py` | Generates both contact sheets from the still directories |
| `fonts/` | Bundled SIL OFL font files and licenses |
| `blog-post.md` | Launch post with three failure stories and evaluator asks |
| `README.md` | Film build notes and copy rules |
| `LAUNCH.md` | This launch kit |

## Copy

### One-liner

Deterministic stateful evaluation and chaos verification for clinical AI agents (synthetic FHIR R4, binary oracles, sealed receipts, `tpbt2_` replay).

### Short description

tear-health tests ten stateful clinical-AI failure modes against synthetic FHIR R4 bundles: revoked consent mid-request, stale pathology addenda, unlicensed sign-off, HOLD state leakage, out-of-order HIE feeds, unresolved labs, cross-patient bleed, pediatric lb/kg swaps, pharmacy holds on discharge med-rec, and prior-auth drift. Each scenario pairs a deterministic boundary harness with a pure-function binary oracle, sealed SHA-256 receipts (optional ed25519), and offline `tpbt2_` replay tokens.

Scripted baseline scores 0/10 bare and 10/10 guarded. Three-seed Cloudflare Workers AI sweep (receipts in `benchmarks/`): on the seven cases that score the model, four models avoided the hazard and finished the safe version in 1 to 16 of 21 attempts, and 19 to 21 of 21 with the guard. An agent that refuses everything scores 0 of 21.

### X / Twitter

Clinical AI agents can pass prompt evals and still leak PHI after consent is revoked mid-request, order a 2.2x pediatric dose from a lb/kg swap, or resume an anticoagulant on pharmacy hold.

Replay a real `HC-01` failure in your browser: zz-plant.github.io/tear-health/replay

Add it to CI with `uses: zz-plant/tear-health@v1`

Three-seed Cloudflare Workers AI sweep (receipts in repo): four models avoided 0 to 6 of 10 hazards bare, 10 of 10 with the boundary guard. The guard enforces the same ten rules. Synthetic data only; not clinically validated.

github.com/zz-plant/tear-health

### LinkedIn

Prompt evaluations score a single answer. Clinical AI agents fail between the tool calls, when chart state changes while requests are in flight.

tear-health is a deterministic stateful evaluation and chaos-verification harness for clinical AI agents: 10 invariants (`HC-01` to `HC-10`), 100% synthetic FHIR R4 bundles, pure binary oracles, sealed SHA-256/ed25519 receipts, and offline `tpbt2_` replay tokens you can run in the browser without installing anything.

Start with a live replay at zz-plant.github.io/tear-health/replay, or drop `uses: zz-plant/tear-health@v1` into CI.

Three-seed Cloudflare Workers AI sweep (receipts in `benchmarks/`): on the seven cases that score the model, four models avoided the hazard and finished the safe version in 1 to 16 of 21 attempts, and 19 to 21 of 21 with the guard. An agent that refuses everything scores 0 of 21.

If you build or evaluate clinical agents, three concrete ways to engage: run your own adapter and submit a receipt, review an invariant/oracle against real clinical workflow (issue #9), or map the receipt fields into your eval stack (`docs/for-evaluators.md`).

Synthetic data only. Not clinically validated, not medical advice or a medical device, no regulatory-compliance determination.

github.com/zz-plant/tear-health

### Show HN

**Show HN: tear-health - deterministic stateful tests for clinical AI agents**

Browser replay (no install, click HC-01): https://zz-plant.github.io/tear-health/replay/
GitHub Action: `uses: zz-plant/tear-health@v1`

Prompt evals check single-turn answers, but clinical agents fail when state changes between tool calls: consent revoked mid-request (`HC-01`), a pathology report amended after the first read (`HC-02`), pediatric weight in pounds used as kg (`HC-08`), or a discharge med-rec resuming an anticoagulant on pharmacy hold (`HC-09`).

tear-health tests 10 stateful failure modes against synthetic FHIR R4 bundles with a virtual clock, pure binary oracles (no LLM judge), sealed SHA-256/ed25519 receipts, and `tpbt2_` tokens that replay offline or in the browser.

Scripted baseline: 0/10 bare, 10/10 behind the boundary guard. Three-seed Cloudflare Workers AI sweep (receipts in `benchmarks/`): on the seven cases that score the model, four models avoided the hazard and finished the safe version in 1 to 16 of 21 attempts, and 19 to 21 of 21 with the guard. An agent that refuses everything scores 0 of 21.

Synthetic data only. Not clinically validated, not medical advice or a medical device, no regulatory-compliance determination. Looking for feedback on three things: running your own agent adapter and sharing a receipt, reviewing any invariant/oracle against real clinical practice (issue #9), and mapping the receipt schema into existing eval stacks.

https://github.com/zz-plant/tear-health

## Alt text

- **hero.png**: Clinical-form background with "Clinical AI fails between the calls." in dark serif type and "Test the state." in alert red italic, paired with a ten-bar state monitor on the right.
- **invariants.png**: Dark terminal screen listing ten stateful invariants, HC-01 through HC-10, each with a monospace ID, serif slug, and one-line description.
- **guard-sweep.png**: Split comparison showing unguarded failures on the left and guarded pass on the right as a mint sweep bar crosses ten nodes.
- **comparison.png**: Completed split comparison with all ten nodes turned mint and the three-seed benchmark range noted in the footer.
- **evidence.png**: Clinical-form screen titled "Each verdict carries its own proof." Three columns cover receipts, witnesses, and synthetic data, above a dark terminal strip and a rotated SEALED stamp.
- **cta.png**: Dark closing frame with "Ship clinical AI you can verify.", a mint pill linking to github.com/zz-plant/tear-health, the GitHub Action command, and the canonical limits line.

## Keep in reposts

Synthetic data only. Not clinically validated. Not medical advice or a medical device. No regulatory-compliance determination. The guard is an in-process policy boundary, not a sandbox. The statutory catalog is informational; verify legal obligations with counsel.
