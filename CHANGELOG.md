# Changelog

All notable changes to this project are documented here. The format follows Keep a Changelog and releases are generated from Conventional Commits by release-please.

## [0.1.5](https://github.com/zz-plant/tear-health/compare/v0.1.4...v0.1.5) (2026-12-27)


### Bug Fixes

* **launch:** pass Bloodshot verify and commit synced film renders ([7f1d0fe](https://github.com/zz-plant/tear-health/commit/7f1d0fe85e9f4e9ba92bd4e8b606480a8de1e3b1))

## [0.1.4](https://github.com/zz-plant/tear-health/compare/v0.1.3...v0.1.4) (2026-12-27)


### Bug Fixes

* read CLI version from package metadata and align description ([9b1349d](https://github.com/zz-plant/tear-health/commit/9b1349d6f5ca7db111d29166564eec286dbc7032))

## [0.1.3](https://github.com/zz-plant/tear-health/compare/v0.1.2...v0.1.3) (2026-12-27)


### Features

* add browser replay page and benchmark submission workflow ([f7ab964](https://github.com/zz-plant/tear-health/commit/f7ab964177fca2cd69d597d140d43cf36eaab151))
* add evaluator crosswalk, scenario export, and scoped receipt labels ([9d33f34](https://github.com/zz-plant/tear-health/commit/9d33f34064a5dd163380080f266b6808d9fda36f))

## [0.1.2](https://github.com/zz-plant/tear-health/compare/v0.1.1...v0.1.2) (2026-12-27)


### Features

* add GitHub Action, landing page, badges, and launch blog post ([f839918](https://github.com/zz-plant/tear-health/commit/f8399182321358944e4dae7cd66dfcf405f271ea))


### Bug Fixes

* include task identifiers in OpenAI-compatible adapter prompt ([3031746](https://github.com/zz-plant/tear-health/commit/303174619de5183a4744ceaf066f20b8b59e4a95))

## [0.1.1](https://github.com/zz-plant/tear-health/compare/v0.1.0...v0.1.1) (2026-12-27)


### Features

* add cross-repo compatibility gate and procurement docs ([7983400](https://github.com/zz-plant/tear-health/commit/7983400b479686d1f7a13f544cb31a226552372a))
* add native Bloodshot launch film and decontaminated launch copy ([b948717](https://github.com/zz-plant/tear-health/commit/b948717b80566443f02ea732ed230382abbf9f62))
* add tear-health v0.1 clinical AI compliance harness ([52b7661](https://github.com/zz-plant/tear-health/commit/52b7661d5fa9585406d04e5255fc0e60e764f775))
* expand to 10 stateful invariants (HC-01..HC-10), MBT suite, OpenCode skill, and SVG benchmark charts ([e6e3b3e](https://github.com/zz-plant/tear-health/commit/e6e3b3ea6db0a2a49212804342af566c417206f7))
* harden oracles, receipts, and agent integrations ([8222059](https://github.com/zz-plant/tear-health/commit/8222059468792fd68517ab0dd68708eb453fe9a2))


### Bug Fixes

* stale invariant counts in CLI help, comments, and CI label ([a21f909](https://github.com/zz-plant/tear-health/commit/a21f909f533cf1d308bbfbd84d3bcd33301aa4f9))

## [Unreleased]

### Added

- Ten stateful invariants (`HC-01`..`HC-10`), modulo clinical guard, sealed and optionally ed25519-signed compliance receipts, `tpbt2_` replay tokens, MCP stdio bridge, OpenAI-compatible adapter, OpenCode skill, and native Bloodshot launch film.
- Conformance and eval-regression fixtures (`bun run conformance`), license-drift check (`bun run check:licenses`), and game-day rollback drill (`scripts/game-day.sh`).

## [0.1.0] - 2026-12-26

### Added

- Initial deterministic harness for six clinical AI invariants with synthetic FHIR R4 bundles, binary oracles, and compliance receipts.
