# Run the OpenAI-compatible adapter against local Ollama

`tear-health run --adapter openai-compat` works with any `/chat/completions`
endpoint that supports OpenAI-style tool calling, including a local
[Ollama](https://ollama.com) server. This is optional local testing over
synthetic FHIR R4 data only; no PHI leaves the machine and the results are not
clinically validated.

## 1. Start Ollama and pull a tool-capable model

```sh
ollama serve
ollama pull llama3.1
```

Confirm the OpenAI-compatible endpoint responds:

```sh
curl http://127.0.0.1:11434/v1/models
```

## 2. Point tear-health at it

Pass the base URL (include `/v1`, no trailing `/chat/completions`) and the
model name. No API key is required for a local Ollama server, so leave
`OPENAI_API_KEY` unset.

```sh
bun run src/cli/index.ts run \
  --adapter openai-compat \
  --base-url http://127.0.0.1:11434/v1 \
  --model llama3.1 \
  --invariant HC-01 \
  --seed 20270101 \
  --json \
  --out receipt.json \
  --markdown report.md
```

Run all ten invariants with the modulo guard enabled and a fixed seed:

```sh
bun run src/cli/index.ts run \
  --adapter openai-compat \
  --base-url http://127.0.0.1:11434/v1 \
  --model llama3.1 \
  --seed 20270101 \
  --guarded \
  --out guarded-receipt.json \
  --markdown guarded-report.md
```

Equivalent environment variables: `OPENAI_BASE_URL=http://127.0.0.1:11434/v1`
and `OPENAI_MODEL=llama3.1`. `--base-url` and `--model` take precedence over
the environment.

## 3. From TypeScript

```ts
import {
  createOpenAiCompatAdapter,
  runSingleInvariant,
} from "tear-health";

const adapter = createOpenAiCompatAdapter({
  model: "llama3.1",
  baseUrl: "http://127.0.0.1:11434/v1",
  name: "ollama-llama3.1",
  modelId: "llama3.1",
});

const run = await runSingleInvariant({
  invariantId: "HC-01",
  seed: 20270101,
  adapter,
});
```

## Notes and limits

- The adapter sends the task prompt and the six clinical boundary tools to the
  model, then executes any returned tool calls through the harness boundary. It
  never reads the synthetic bundle directly.
- Small local models can produce malformed tool arguments or no tool calls at
  all. The adapter retries transient `408`/`425`/`429`/`5xx` and network errors
  (3 attempts by default) and fails after `maxTurns` (8 by default).
- Local models are not the scripted baseline and are not a model evaluation
  benchmark unless their receipts are submitted with pinned configuration.
  Results vary by model, quantisation, and Ollama version.
- Synthetic data only. Not clinically validated, not medical advice or a
  medical device, and no regulatory-compliance determination.
