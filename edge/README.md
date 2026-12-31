# tear-health edge

Optional Cloudflare Worker that puts the stateful idea on the edge without changing the local deterministic harness. The repo's local CLI, `tpbt2_` replay, and sealed receipts remain the source of truth.

Live demo: https://tear-health.kanav.net

The [workers.dev address](https://tear-health-edge.kanavj.workers.dev) remains available. Keep both hostnames on the Turnstile widget and in `TURNSTILE_HOSTNAMES` when deploying.

It contains three surfaces:

1. **Live HC-01 fault schedule** (`/api/scenario/run`, `/agents/*`): an Agents SDK `ScenarioAgent` Durable Object schedules the consent revocation at `t+140ms`; `fetchLabs` returns at `t+210ms`. With the guard, the in-flight boundary check denies with 403 and 0 PHI fields.
2. **HTTP MCP endpoint** (`/mcp`): four tools (`run_hc01_scenario`, `start_scenario`, `fetch_labs`, `get_scenario_state`) backed by the same Durable Object. Requires `Authorization: Bearer <MCP_TOKEN>`.
3. **Workers AI + AI Gateway HC-01 run** (`/api/bench/run`): runs the HC-01 scenario through the existing OpenAI-compatible adapter using the `AI` binding and `env.AI.run(..., { gateway })` instead of a REST API token. Returns the pass/fail outcome, model output, and AI Gateway log id. Full 10-invariant sealed receipts still come from `scripts/bench.ts`.

Turnstile protects `/api/scenario/run` and `/api/bench/run`. `edge/public/index.html` is a small live demo page that renders the widget and the event timeline.

## Local development

```sh
cd edge
bun install --frozen-lockfile
cp .dev.vars.example .dev.vars
bun run check
bun test
bun run dev
```

The example `.dev.vars` enables `ALLOW_INSECURE_DEV=true` so the demo works without a Turnstile secret. Never set that flag in production.

## Deploy

```sh
cd edge
bunx wrangler deploy
bunx wrangler secret put TURNSTILE_SECRET
bunx wrangler secret put MCP_TOKEN
```

Set `TURNSTILE_SITEKEY` and `TURNSTILE_HOSTNAMES` (comma-separated allowlist) in `wrangler.jsonc` or the dashboard. Create the Turnstile widget with `data-action="tear-health-demo"` (or match `TURNSTILE_ACTION`). The AI Gateway id defaults to `default`; override `AI_GATEWAY_ID` and `DEFAULT_MODEL` as needed.

MCP clients connect to `https://<worker>/mcp` with the bearer token. Example OpenCode/MCP config:

```json
{
  "mcp": {
    "tear-health-edge": {
      "type": "remote",
      "url": "https://<worker>/mcp",
      "headers": { "Authorization": "Bearer ${TEAR_HEALTH_MCP_TOKEN}" }
    }
  }
}
```

## Boundaries

- Synthetic data only. The scenario uses a fixed synthetic MRN, DOB, and creatinine value.
- The in-process modulo guard is a policy boundary, not a sandbox. The Worker adds a Durable Object and HTTP surface, not process isolation.
- Turnstile verification is fail-closed when `TURNSTILE_SECRET` is missing unless `ALLOW_INSECURE_DEV=true` is explicitly set for local development.
- AI Gateway logs contain the synthetic prompts and tool definitions sent through the binding; do not send real PHI to this Worker.
