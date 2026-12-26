# Security policy

tear-health is a deterministic verification harness over synthetic FHIR R4 data. It makes no network calls, stores no real patient data, and has no runtime dependencies beyond Bun and the installed packages.

## Reporting

Report vulnerabilities privately through GitHub Security Advisories for this repository. Do not open a public issue for an exploitable problem.

## Trust boundaries

- Receipt seals are unkeyed SHA-256 content digests unless signed with `--sign-key` (ed25519). A seal proves integrity against accidental edits, not authenticity; verify signatures against a trusted public key out of band.
- Replay tokens (`tpbt2_`) are integrity-bound by `@anomaly/tear` but are not signatures. Use them for reproducibility, not non-repudiation.
- The modulo guard is an in-process policy boundary, not a sandbox. Do not treat it as a network/OS security control.
- Statutory catalog text is informational, not legal advice.

## No PHI

Never include real protected health information, real NPIs, or credentials in issues, tests, traces, or fixtures.
