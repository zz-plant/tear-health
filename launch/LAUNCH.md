# tear-health launch kit

The film and stills in this folder were made in Bloodshot (Blood 0.0.23, Bloodshot 0.1.1) from `tear-health.blood`. It runs 20 seconds at 1920×1080 and 60 fps, with stereo AAC audio.

If the repository is still private when you post, change its visibility first so the link in the CTA frame resolves.

## Files

| File | What it is |
| --- | --- |
| `tear-health-launch.mp4` | 20 s, 1080p60, H.264 + AAC |
| `tear-health-launch.wav` | 20 s audio master, −20.0 LUFS, −2.1 dBTP |
| `tear-health-launch.srt` | Sidecar captions |
| `tear-health.blood` | Film source |
| `tear-health-launch-vertical.mp4` | 20 s, 1080x1920 (9:16), H.264 + AAC |
| `tear-health-launch-vertical.wav` | 20 s vertical audio master |
| `tear-health-launch-vertical.srt` | Vertical sidecar captions |
| `tear-health-vertical.blood` | Vertical film source |
| `stills/` | Six 1920×1080 frames: hero, invariants, guard-sweep, comparison, evidence, cta |
| `stills-vertical/` | Six 1080×1920 frames for the vertical cut |
| `contact-sheet.png` | Six-frame overview |
| `contact-sheet-vertical.png` | Six-frame vertical overview |
| `fonts/` | Newsreader and Fragment Mono, SIL OFL, licenses beside the files |

## Copy

### One-liner

Deterministic tests for the stateful failures clinical AI agents make between calls.

### Short description

tear-health runs ten clinical failure scenarios against synthetic FHIR R4 data: revoked consent mid-request, stale pathology addenda, non-NPI sign-off, HOLD state, out-of-order HIE feeds, unresolved labs, cross-patient bleed, pound-to-kilogram swaps, pharmacy holds, and prior-auth drift. Each scenario has a stateful harness, a binary oracle, and a sealed receipt. Failures come with a `tpbt2_` replay token and the minimal seed that reproduces them offline.

The scripted baseline scores 0/10 unguarded and 10/10 behind the modulo guard. On all ten invariants, a live Cloudflare Workers AI run had gemma-4-26b at 5/10 and glm-4.7-flash at 6/10 bare; both reached 10/10 with the guard.

### X / Twitter

Clinical AI agents can pass every prompt eval and still leak PHI after consent is revoked, sign orders on a stale pathology report, or resume a drug on pharmacy hold.

tear-health is a deterministic harness for ten of those stateful failures, with sealed receipts and replay tokens.

github.com/zz-plant/tear-health

### LinkedIn

We built tear-health to test the part of clinical AI that prompt evaluations miss: state carried between tool calls.

Ten scenarios, each with a synthetic FHIR R4 bundle, a deterministic boundary harness, and a pure-function oracle. Run the scripted baseline bare and it fails all ten. Put the modulo guard in front and it passes all ten. Every failing run produces a sealed receipt and a `tpbt2_` replay token that reruns the failure offline.

On all ten invariants, a live Workers AI baseline run put gemma-4-26b at 5/10 and glm-4.7-flash at 6/10 bare; both hit 10/10 with the guard. The numbers are in the repo with the receipts.

It ships with an OpenCode skill and an MCP bridge. Synthetic data only, no network egress during local verification.

github.com/zz-plant/tear-health

### Show HN

**Show HN: tear-health – deterministic tests for stateful clinical AI failures**

We test ten failure modes that show up between tool calls: consent revoked mid-request, a stale pathology addendum, unlicensed sign-off, HOLD accounts, late HIE data, unresolved labs, cross-patient context, pediatric unit swaps, discharge med-rec conflicts, and prior-auth drift.

Each scenario pairs a synthetic FHIR R4 bundle with a stateful harness and a binary oracle. The demo runs a scripted baseline twice, bare and behind a small boundary guard, and emits sealed receipts (SHA-256, optional ed25519). Failures carry a `tpbt2_` replay token and the minimal seed.

A live Workers AI run on all ten invariants scored gemma-4-26b 5/10 and glm-4.7-flash 6/10 bare; both 10/10 guarded. It is early (v0.1, synthetic data only, no clinical or legal claims), and I would like feedback on the invariants and the receipt format.

github.com/zz-plant/tear-health

## Alt text

- **hero.png** — Warm paper background with "Clinical AI fails between the calls." in black serif type and "Test the state." in vermilion italic. A ten-bar state monitor sits on the right.
- **invariants.png** — Dark screen listing ten clinical invariants, HC-01 through HC-10, each with a monospace ID, serif name, and one-line description.
- **guard-sweep.png** — Split screen, paper left and deep teal right. The left reads UNGUARDED 0/10; the right reads WITH MODULO GUARD 10/10. A mint sweep bar crosses ten dots along the bottom, turning them from coral to mint.
- **comparison.png** — The split comparison after the sweep: 0/10 unguarded, 10/10 guarded, all ten dots mint.
- **evidence.png** — Paper screen titled "Each verdict carries its own proof." Three columns cover receipts, witnesses, and synthetic data. A dark terminal strip sits below and a rotated SEALED stamp sits at the upper right.
- **cta.png** — Dark closing frame with "Ship clinical AI you can verify." in cream and mint, a mint pill linking to github.com/zz-plant/tear-health, and a one-line disclaimer.

## Keep in reposts

Synthetic data only. The guard is an in-process policy boundary, not a sandbox. The statutory catalog is informational, not legal advice. The scripted baseline is a demo subject, not a model evaluation.
