## Benchmark submission

- **Model:** `<provider/model>`
- **Provider / endpoint:** `<Cloudflare Workers AI | OpenAI-compatible URL>`
- **Run date:** `<YYYY-MM-DD>`
- **Seed:** `20270101`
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
