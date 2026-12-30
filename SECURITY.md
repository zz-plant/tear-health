# Security policy

tear-health is a deterministic verification harness over synthetic FHIR R4 data. It makes no network calls, stores no real patient data, and has no runtime dependencies beyond Bun and the installed packages.

## Reporting

Report vulnerabilities privately through GitHub Security Advisories for this repository. Do not open a public issue for an exploitable problem.

## Trust boundaries

- Receipt seals are unkeyed SHA-256 content digests unless signed with `--sign-key` (ed25519). A seal proves integrity against accidental edits, not authenticity; verify signatures against a trusted public key out of band.
- Proxy receipts (`fhir-mcp --sign-key --receipts`) are signed and chained. Anyone who can read the key can sign a new history, and receipts cut off the end of the file aren't noticed. Keep the key and the file where the agent can't reach them ([limits](docs/fhir-mcp-proxy.md#what-a-receipt-doesnt-show)).
- Replay tokens (`tpbt2_`) are integrity-bound by `@anomaly/tear` but are not signatures. Use them for reproducibility, not non-repudiation.
- The modulo guard is an in-process policy boundary, not a sandbox. Do not treat it as a network/OS security control.
- Statutory catalog text is informational, not legal advice.

## No PHI

Never include real protected health information, real NPIs, or credentials in issues, tests, traces, or fixtures.

## Supply chain and release integrity

- Lockfile: CI installs with `bun install --frozen-lockfile`. Do not commit lockfile-bypassing installs.
- Dependency updates: Dependabot PRs are grouped, cooled down, and require CI (typecheck, tests, conformance, license check).
- License drift: `bun run check:licenses` fails on GPL/AGPL/SSPL/UNLICENSED or unknown dependency licenses outside the allowlist.
- Releases: tag-triggered workflow builds, attests SLSA provenance, signs artifacts with Sigstore, and publishes to npm via OIDC trusted publishing (no long-lived registry token). A `CROSS_REPO_TOKEN` is optional for private cross-repo contract checks.
- No secrets in git: local `.env` files are gitignored; never commit API keys or Cloudflare tokens.
- Agent boundaries: see `docs/agent-boundaries.md`.
