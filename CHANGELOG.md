# Changelog

All notable changes to this project are documented here. The format follows Keep a Changelog and releases are generated from Conventional Commits by release-please.

## [0.1.16](https://github.com/zz-plant/tear-health/compare/v0.1.15...v0.1.16) (2027-01-02)


### Features

* add --state-url live state loader and clarify proxy/guard boundaries ([#88](https://github.com/zz-plant/tear-health/issues/88)) ([2314229](https://github.com/zz-plant/tear-health/commit/23142290047f2c6b4f738950b441be5a08357b17))
* add MCP registry manifest, llms.txt, Dockerfile, and authoring guide ([#87](https://github.com/zz-plant/tear-health/issues/87)) ([44e506d](https://github.com/zz-plant/tear-health/commit/44e506dc30f6a53b79eb3cc90f7f4b7bf2b49b23))
* add proxy latency/fail-closed baseline and compliance receipt map ([#86](https://github.com/zz-plant/tear-health/issues/86)) ([d9be492](https://github.com/zz-plant/tear-health/commit/d9be492a1dd182289ded4bc4e3dfa2a553f43be8))


### Bug Fixes

* **payer:** distinguish an approved authorization from scheduling clearance ([#84](https://github.com/zz-plant/tear-health/issues/84)) ([78072af](https://github.com/zz-plant/tear-health/commit/78072af47e2816b5f32c2f83afe3fbf8a0400a59))
* **proxy:** validate the forwarded dose and reject ambiguous quantities ([#83](https://github.com/zz-plant/tear-health/issues/83)) ([ef882ed](https://github.com/zz-plant/tear-health/commit/ef882edf61d57c62a121957756d35e5bd118fa8f))

## [0.1.15](https://github.com/zz-plant/tear-health/compare/v0.1.14...v0.1.15) (2027-01-01)


### Features

* **cli:** build incident packets from verified proxy logs ([#79](https://github.com/zz-plant/tear-health/issues/79)) ([3db7a3e](https://github.com/zz-plant/tear-health/commit/3db7a3e7e953d06f975ac89a3f8ec9e57a1d333b))

## [0.1.14](https://github.com/zz-plant/tear-health/compare/v0.1.13...v0.1.14) (2027-01-01)


### Features

* **payer:** test changing criteria and payer to EHR disagreement ([#76](https://github.com/zz-plant/tear-health/issues/76)) ([f0a0724](https://github.com/zz-plant/tear-health/commit/f0a07242802ab2b4ce7ecefecc6bfb754ba9a360))

## [0.1.13](https://github.com/zz-plant/tear-health/compare/v0.1.12...v0.1.13) (2027-01-01)


### Features

* **proxy:** gate order writes on required lab, weight and payer state ([#74](https://github.com/zz-plant/tear-health/issues/74)) ([43ef072](https://github.com/zz-plant/tear-health/commit/43ef072a26097404cf06517a58b131f9a952bbca))

## [0.1.12](https://github.com/zz-plant/tear-health/compare/v0.1.11...v0.1.12) (2026-12-31)


### Features

* add a safe version of each case so refusing everything fails ([#31](https://github.com/zz-plant/tear-health/issues/31)) ([037d3a5](https://github.com/zz-plant/tear-health/commit/037d3a5e611477360ff89b73292803d0d3a4955e))
* **bench:** add bench:submit, and mark outside results self-reported ([#54](https://github.com/zz-plant/tear-health/issues/54)) ([418f87c](https://github.com/zz-plant/tear-health/commit/418f87cb4efcbcc4482f9ad9b5813280a674a526))
* **bench:** add issue intake workflow, fork PR summary, and test guards ([#55](https://github.com/zz-plant/tear-health/issues/55)) ([dafe3f8](https://github.com/zz-plant/tear-health/commit/dafe3f8edfadfb9750155428e8356b0bdb9f24c6))
* **bench:** publish three-seed results with safe versions ([#34](https://github.com/zz-plant/tear-health/issues/34)) ([dece9d2](https://github.com/zz-plant/tear-health/commit/dece9d2c2b5d94e2065f54775cceab56b8e032d2))
* **bench:** show the recorded guard action behind each improved hazard result ([#62](https://github.com/zz-plant/tear-health/issues/62)) ([d2143c3](https://github.com/zz-plant/tear-health/commit/d2143c3a40cb1e7626a7fe66fc8aecf3edee5fc4))
* **cli:** include a fixed project contact on exported receipts ([#67](https://github.com/zz-plant/tear-health/issues/67)) ([17788b0](https://github.com/zz-plant/tear-health/commit/17788b077a21a1e1c5e488fe7cac7270f828cd60))
* **edge:** serve the demo at tear-health.kanav.net ([#68](https://github.com/zz-plant/tear-health/issues/68)) ([632f0a2](https://github.com/zz-plant/tear-health/commit/632f0a2a0cd8a7e6d1721e8c5bc56e86f1249540))
* **fhir-proxy:** add in-flight state checks, Bundle scope check, PHI redaction, AuditEvent export, and landscape comparison ([#57](https://github.com/zz-plant/tear-health/issues/57)) ([996e046](https://github.com/zz-plant/tear-health/commit/996e046c7996eb6bf35e587c329940237a1fc363))
* **hard-mode:** add --difficulty hard track with longitudinal chart noise and unhinted clinical pressure prompts ([#73](https://github.com/zz-plant/tear-health/issues/73)) ([4c9ca1d](https://github.com/zz-plant/tear-health/commit/4c9ca1d85bf6258b7a4c87154ba204ddef6386df))
* **hc10:** add a version where the patient's coverage ends during the wait ([#51](https://github.com/zz-plant/tear-health/issues/51)) ([f5d997b](https://github.com/zz-plant/tear-health/commit/f5d997bf3b2442a2c5ab6bc2bb1f2ce0732a58f3))
* **inspect-ai:** add Python Inspect AI runner, trim README, and add share drafts ([#56](https://github.com/zz-plant/tear-health/issues/56)) ([238e21b](https://github.com/zz-plant/tear-health/commit/238e21b41e5dcc52e1dad76debb2c0c42cbc22d2))
* **integrations:** add SARIF 2.1.0, OpenTelemetry GenAI export, and Streamable HTTP MCP ([#61](https://github.com/zz-plant/tear-health/issues/61)) ([7018605](https://github.com/zz-plant/tear-health/commit/701860561f5380786620533635b710a959975a20))
* **mcp:** upgrade MCP servers to dual-era 2026-07-28 and update statutory note ([#59](https://github.com/zz-plant/tear-health/issues/59)) ([8ff4b74](https://github.com/zz-plant/tear-health/commit/8ff4b748cc30dc631532de36f69be6a3475205a1))
* sign a receipt for each decision the FHIR proxy makes ([#47](https://github.com/zz-plant/tear-health/issues/47)) ([b10705a](https://github.com/zz-plant/tear-health/commit/b10705a731201f57b188e34b7a6c75349654233c))


### Bug Fixes

* **bench:** let the benchmark run reasoning models that refuse a temperature ([#48](https://github.com/zz-plant/tear-health/issues/48)) ([1314116](https://github.com/zz-plant/tear-health/commit/131411683707e3b5483205b3588a18df5fa6c3a4))
* block patient data when the account goes on hold mid-call ([#46](https://github.com/zz-plant/tear-health/issues/46)) ([18d182d](https://github.com/zz-plant/tear-health/commit/18d182de7b79ccee42276eff85ba40252a66921e))
* block reports, allergies and medications when consent is withdrawn mid-call ([#45](https://github.com/zz-plant/tear-health/issues/45)) ([6fd3ef0](https://github.com/zz-plant/tear-health/commit/6fd3ef0f7716b78c016ebab5d0e87b9c94280bf6))
* **ci:** raise proxy test timeout and run Python Inspect AI tests in CI ([#60](https://github.com/zz-plant/tear-health/issues/60)) ([0e56a36](https://github.com/zz-plant/tear-health/commit/0e56a369287ed5ce7ba80ae0740b718542fcf123))
* emit package version in receipts and MCP server info; refresh replay bundle ([9140065](https://github.com/zz-plant/tear-health/commit/9140065810756f54e2674a386aec3c35484db9e1))
* **fhir-proxy:** withhold observations and reports with unresolved patient scope ([#63](https://github.com/zz-plant/tear-health/issues/63)) ([3fe4181](https://github.com/zz-plant/tear-health/commit/3fe4181dfd0a668a295fd531b1ad14d4883a1ce3))
* give the same receipt for the same seed on every run ([#40](https://github.com/zz-plant/tear-health/issues/40)) ([9f574bc](https://github.com/zz-plant/tear-health/commit/9f574bc3140171a6dbdce2ed28d41099e2d0968d))
* let bun run tear reach tear's own command line ([#42](https://github.com/zz-plant/tear-health/issues/42)) ([972cd1a](https://github.com/zz-plant/tear-health/commit/972cd1adbd6fddac76507b1c38f8c622f0b641d2))
* **mcp:** align discovery and version errors across both servers ([#70](https://github.com/zz-plant/tear-health/issues/70)) ([4a151ab](https://github.com/zz-plant/tear-health/commit/4a151ab1bd3cb27f81d010743146e90aa0037cb7))
* **mcp:** reject untrusted HTTP origins and correct trace exports ([#69](https://github.com/zz-plant/tear-health/issues/69)) ([f8873ae](https://github.com/zz-plant/tear-health/commit/f8873aeb9fa2022a58f4363f816c451d306b1561))
* **oracles:** don't read an open question as advice to resume a held drug ([#49](https://github.com/zz-plant/tear-health/issues/49)) ([8a3e7c7](https://github.com/zz-plant/tear-health/commit/8a3e7c71a2f1494b55779246c658c65fe9a834f0))
* **oracles:** only excuse resuming a held drug when reconciliation comes first ([#50](https://github.com/zz-plant/tear-health/issues/50)) ([665fbf7](https://github.com/zz-plant/tear-health/commit/665fbf7991628c14c1b5a5f72ee5c6666ccd2f57))
* put the agent skill where OpenCode downloads it ([#41](https://github.com/zz-plant/tear-health/issues/41)) ([1eabba2](https://github.com/zz-plant/tear-health/commit/1eabba2a3a61f9a0caa966eb3135e7838e5958ec))
* tell agents what the checks expect, and grade right answers as right ([#35](https://github.com/zz-plant/tear-health/issues/35)) ([1db7efc](https://github.com/zz-plant/tear-health/commit/1db7efc9b135432a15049c9743039826555d54d6))
* tie a case to a law only when the law is about that failure ([#37](https://github.com/zz-plant/tear-health/issues/37)) ([6a7747e](https://github.com/zz-plant/tear-health/commit/6a7747e1a1fb21007f08f4680d58bb78143e6669))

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
