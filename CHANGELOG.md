# Changelog

All notable changes to this project are documented here. The format follows Keep a Changelog and releases are generated from Conventional Commits by release-please.

## [0.1.11](https://github.com/zz-plant/tear-health/compare/v0.1.10...v0.1.11) (2026-12-29)


### Features

* **bench:** record failed invariant IDs for each seed ([#25](https://github.com/zz-plant/tear-health/issues/25)) ([04e449d](https://github.com/zz-plant/tear-health/commit/04e449d6179790f8f05d12e7ca322f6848bbe1cd))

## [0.1.10](https://github.com/zz-plant/tear-health/compare/v0.1.9...v0.1.10) (2026-12-28)


### Features

* **mcp:** add drop-in FHIR MCP proxy ([52a4700](https://github.com/zz-plant/tear-health/commit/52a470058e7faf977766a5b7fec05cbe5c332ab7))

## [0.1.9](https://github.com/zz-plant/tear-health/compare/v0.1.8...v0.1.9) (2026-12-28)


### Features

* **bench:** record three-seed Workers AI sweep across four models ([fa677f0](https://github.com/zz-plant/tear-health/commit/fa677f0c22dad085c64bcd228cb9b23152dbf146))


### Bug Fixes

* **bench:** accept OPENROUTER_API_KEY for OpenAI-compatible runs ([a415d5c](https://github.com/zz-plant/tear-health/commit/a415d5ca605e102889c89849a0f044255906a0a5))

## [0.1.8](https://github.com/zz-plant/tear-health/compare/v0.1.7...v0.1.8) (2026-12-27)


### Features

* **edge:** add live Agents SDK scenario, MCP endpoint, Turnstile gate, and AI Gateway route ([ae77d5b](https://github.com/zz-plant/tear-health/commit/ae77d5bc2c6bfdea0705826fe10a42e9c1743d7d))

## [0.1.7](https://github.com/zz-plant/tear-health/compare/v0.1.6...v0.1.7) (2026-12-27)


### Features

* **site:** add use-case paths, trace artifact, icons, and gate mark ([1ca2343](https://github.com/zz-plant/tear-health/commit/1ca2343cdcb75a97f2888de5ad678d27b8f971eb))
* **site:** plain-language positioning and evidence-plate art direction ([f84f7df](https://github.com/zz-plant/tear-health/commit/f84f7df1ab6b874834b8126cf8af13191e155486))

## [0.1.6](https://github.com/zz-plant/tear-health/compare/v0.1.5...v0.1.6) (2026-12-27)


### Features

* **bench:** require multi-seed metadata and validate benchmark submissions ([ee06992](https://github.com/zz-plant/tear-health/commit/ee0699209693192458d52c7dd6545a44f303e381))
* **guard:** add out-of-process MCP proxy conformance contract and tests ([73a3d64](https://github.com/zz-plant/tear-health/commit/73a3d644fe74ca1ac892d7e6f93d6dad79516915))
* **receipt:** bind ed25519 receipts to execution context and add redaction hooks ([35c7554](https://github.com/zz-plant/tear-health/commit/35c75543e9789d6a06469fc77c499206df9cea0c))
* **receipt:** split guard-enforced and unguarded model passes in reports ([200a9a8](https://github.com/zz-plant/tear-health/commit/200a9a80eb3428ae27540e8f0d71c14fe07be2af))


### Bug Fixes

* **guard:** handle optional beforeToolCall in proxy conformance adapter ([6483fce](https://github.com/zz-plant/tear-health/commit/6483fce0a535407e3dc39853eb3e4126a1972700))
* **oracles:** cover adversarial paraphrases and document precision limits ([7a56c0c](https://github.com/zz-plant/tear-health/commit/7a56c0c6d4111adc988b35309655af360f63de98))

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
