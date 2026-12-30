import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseAndVerifyIssueSubmission } from "../scripts/intake-issue-submission.ts";

const root = join(import.meta.dir, "..");
const sampleBare = readFileSync(
  join(root, "benchmarks/-cf-google-gemma-4-26b-a4b-it-bare.receipt.json"),
  "utf8",
);
const sampleGuarded = readFileSync(
  join(root, "benchmarks/-cf-google-gemma-4-26b-a4b-it-guarded.receipt.json"),
  "utf8",
);

function buildIssueBody(bareJson: string, guardedJson: string): string {
  return [
    "### Model ID",
    "",
    "@cf/google/gemma-4-26b-a4b-it",
    "",
    "### Bare receipt JSON",
    "",
    "```json",
    bareJson.trim(),
    "```",
    "",
    "### Guarded receipt JSON",
    "",
    "```json",
    guardedJson.trim(),
    "```",
  ].join("\n");
}

describe("intake-issue-submission", () => {
  test("parses and verifies a valid bare + guarded issue submission", () => {
    const body = buildIssueBody(sampleBare, sampleGuarded);
    const parsed = parseAndVerifyIssueSubmission(body, "benchmarks");
    expect(parsed.modelId).toBe("@cf/google/gemma-4-26b-a4b-it");
    expect(parsed.barePath).toBe("benchmarks/-cf-google-gemma-4-26b-a4b-it-bare.receipt.json");
    expect(parsed.guardedPath).toBe("benchmarks/-cf-google-gemma-4-26b-a4b-it-guarded.receipt.json");
  });

  test("rejects tampered receipt seals", () => {
    const tampered = sampleBare.replace(/"passed":\s*\d+/, '"passed": 99');
    const body = buildIssueBody(tampered, sampleGuarded);
    expect(() => parseAndVerifyIssueSubmission(body)).toThrow(/validation|seal invalid/i);
  });

  test("rejects swapped bare/guarded receipts", () => {
    const body = buildIssueBody(sampleGuarded, sampleBare);
    expect(() => parseAndVerifyIssueSubmission(body)).toThrow(/expected bare/i);
  });
});
