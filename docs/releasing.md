# Releasing

Releases are tag-driven (`v*`). `.github/workflows/release.yml` packs the npm tarball, verifies the repo, attests SLSA provenance, signs artifacts with Sigstore, and creates a GitHub release. npm publishing is a separate job gated by `PUBLISH_NPM=true` and uses OIDC trusted publishing (no long-lived npm token).

## One-time trusted publisher setup (npm)

1. Claim the `tear-health` package name on npm (or change `name` in `package.json`).
2. In the package's Trusted Publisher settings, add a GitHub Actions publisher:
   - Owner: `zz-plant`
   - Repository: `tear-health`
   - Workflow filename: `release.yml`
3. Set the repository variable `PUBLISH_NPM` to `true` when ready to publish.

## Cut a release

1. Merge the release-please PR.
2. Push the `vX.Y.Z` tag.
3. Confirm the workflow run is green, artifacts are signed, and the npm release appears.

## Before tagging

```sh
./scripts/bootstrap.sh
bun run conformance
bun run check:licenses
./scripts/game-day.sh
./launch/render.sh   # if the film or copy changed
```

## Cross-repo contracts

The `cross-repo-contracts` workflow checks out `zz-plant/clinical-calculation-evidence` into `vendor/cce`. For private repos, add a `CROSS_REPO_TOKEN` secret with read access to both repos; once both are public, the default token works.

## Rollback

See `docs/compatibility.md`. Revert the tag/commit, clear caches, rerun `scripts/game-day.sh`, and keep the previous checker version for old receipts.

## Bump the pinned CCE fixture commit

`cross-repo-contracts` checks out `zz-plant/clinical-calculation-evidence` at the SHA pinned in `.github/workflows/contracts.yml`. After changing CCE schemas, fixtures, or `scripts/verify_compat.py`:

1. Push the CCE change and record the new commit SHA.
2. Update `ref:` in `.github/workflows/contracts.yml` to that SHA.
3. Run `bun run compat` locally against the sibling checkout, then push.
4. Confirm `cross-repo-contracts` passes on the PR.

## Social preview

Upload `assets/social-preview.png` (1280×640, rendered from `assets/tear-health-og-banner.svg`) under GitHub repo Settings → General → Social preview. The landing page at `docs/index.html` is the homepage URL.
