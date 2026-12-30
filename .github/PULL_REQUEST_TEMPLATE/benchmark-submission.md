## Benchmark submission

<!-- `bun run bench:submit` fills this in for you and saves it in out/bench-submit/. -->

- **Model:** `<provider/model>`
- **Model revision / digest:** `<version or digest, or "not exposed">`
- **Provider / endpoint:** `<Cloudflare Workers AI | OpenAI-compatible URL>`
- **Guard mode:** `bare` and `modulo-guard`
- **Run date:** `<YYYY-MM-DD>`
- **Seeds:** `20270101`, `20270102`, `20270103`
- **Source:** self-reported
- **Run count per configuration:** `<number>`
- **Trace attachments (optional):** `<path sha256:<digest> redaction mode, or none>`
- **Command:**
  ```sh
  <exact bench command>
  ```

## Results

<!-- Paste the comparison table for your model, bare and guarded. -->

- Bare pass rate:
- Guarded pass rate:
- Adapter or prompt changes from defaults: none / describe
- Endpoint errors, tool-calling limits, or retries: none / describe

## Checklist

- [ ] Added sealed `benchmarks/*-bare.receipt.json` and `*-guarded.receipt.json` plus matching `.report.md` files
- [ ] Ran `bun run bench:sync`
- [ ] Ran `bun run bench:check`, `bun run conformance`, and `bun test`
- [ ] No credentials, real patient data, or real NPIs in receipts, reports, or logs
- [ ] Read `docs/benchmark-submissions.md`

> **Statutory notice (non-binding):** Statutory tags and citations in this repository are informational and non-binding: not legal advice, not a regulatory-compliance determination, and not a clinical validation. Verify obligations with qualified counsel. Synthetic data only.
