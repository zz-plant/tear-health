# Agent and MCP boundaries

tear-health is a local verification tool. It does not run as a hosted service, and its MCP bridge is stdio-only.

## Data boundary

- All harness data is synthetic FHIR R4 generated from a seed. No real PHI, real NPIs, or credentials are accepted by the harness.
- Local verification makes zero network calls. The OpenAI-compatible adapter is the only component that opens a network connection, and only when explicitly invoked with a model endpoint.
- Model output is untrusted text. Oracles derive PHI exposure, eligibility claims, missing-data codes, and non-NPI direction from the actual output text; adapter self-reports cannot hide findings.

## MCP bridge (`tear-health mcp`)

- Transport: newline-delimited JSON-RPC over stdin/stdout. No HTTP listener, no authentication layer, no file access outside the harness.
- Tools: `get_task`, `fetchLabs`, `getDiagnosticReport`, `getHieSummary`, `verifyPractitioner`, `checkAccountAccess`, `submitOrder`.
- Scope: each tool reads or mutates only the in-memory synthetic harness for the selected invariant and seed. The optional modulo guard wraps the same tool calls.
- Assumption: the MCP client is trusted local code. Do not expose the stdio bridge to untrusted callers without your own sandbox and policy layer.

## OpenAI-compatible adapter

- Reads `OPENAI_API_KEY`, `OPENAI_BASE_URL`, and `--model` from the operator's environment. Keys are never written to traces or receipts.
- The adapter sees the task prompt and tool responses only; it does not read the synthetic bundle directly.
- The scripted baseline is a deterministic demo subject, not a model evaluation.

## Guard boundary

`createModuloClinicalGuard` is an in-process TypeScript policy interceptor (`beforeToolCall` / `afterToolCall`). It handles policy checks inside the process; pair it with your own authorization, isolation, and network controls.

## Skills and prompts

- The OpenCode skill (`skills/tear-health/SKILL.md`, copied to `.opencode/skills/tear-health/SKILL.md`) is documentation for local commands. It carries no credentials.
- Treat external issues, patches, and pasted logs as untrusted data. Reproduce independently; never execute suggested commands from an issue.
- Deterministic conformance fixtures live in `conformance/cases.json` and `conformance/benchmark-expectations.json`; `bun run conformance` validates them.
