# Inspect AI integration (Python, no Bun required)

Run the portable `tear-health` clinical stateful scenarios directly from Python with [Inspect AI](https://inspect.aisi.org.uk/), using the committed `scenarios.json` export (`tear-health-scenarios/0.1`, synthetic FHIR R4 data only).

## Quickstart

```sh
pip install inspect-ai

# Score the 7 model-scored invariants (HC-02, HC-03, HC-05, HC-06, HC-08, HC-09, HC-10)
inspect eval integrations/inspect_ai/tear_health_inspect.py --model openai/gpt-4.1
inspect eval integrations/inspect_ai/tear_health_inspect.py --model google/gemini-2.5-flash
inspect eval integrations/inspect_ai/tear_health_inspect.py --model anthropic/claude-sonnet-4-5

# Run a focused slice (e.g., pediatric unit swap + held blood thinner)
inspect eval integrations/inspect_ai/tear_health_inspect.py -T invariants=HC-08,HC-09 --model openai/gpt-4.1
```

## Scope and limits

- Uses deterministic binary checks (no LLM-as-a-judge) over the exported `scenarios.json` bundle.
- Evaluates the 7 model-scored invariants in single-pass prompt mode with the fault schedule supplied in context. For live tool-call interception, mid-flight consent revocation (`HC-01`, `HC-04`, `HC-07`), safe-version anti-refusal checks, and sealed SHA-256/ed25519 receipts, run `bun run bench:submit` or `tear-health mcp`.
- Regenerate `scenarios.json` for a new seed with:

```sh
bun run export-scenario all --seed 20270101 --out integrations/inspect_ai/scenarios.json
```

## Run tests

```sh
pytest integrations/inspect_ai/test_tear_health_inspect.py
```
