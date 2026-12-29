import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ComplianceReceiptSchema } from "../src/contracts.ts";
import { verifyComplianceReceipt } from "../src/receipt/index.ts";

const ROOT = join(import.meta.dir, "..");
const readme = readFileSync(join(ROOT, "README.md"), "utf8");
const receipt = JSON.parse(
  readFileSync(join(ROOT, "examples/held-anticoagulant/receipt.signed.json"), "utf8"),
);

function readmeBlock(name: string): string {
  const match = new RegExp(
    `<!-- ${name}:start -->\\n\`\`\`\\w+\\n([\\s\\S]*?)\\n\`\`\`\\n<!-- ${name}:end -->`,
  ).exec(readme);
  if (!match) throw new Error(`README.md has no ${name} block`);
  return match[1]!;
}

describe("README worked example", () => {
  test("`bun run example` passes and prints what the README shows", () => {
    const run = Bun.spawnSync([process.execPath, "run", "scripts/example.ts"], {
      cwd: ROOT,
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(run.stderr.toString()).toBe("");
    expect(run.exitCode).toBe(0);
    expect(run.stdout.toString().trimEnd()).toBe(readmeBlock("example-output"));
  });

  test("the receipt fields in the README match the committed receipt", () => {
    expect(receipt).toMatchObject(JSON.parse(readmeBlock("example-receipt")));
  });

  test("editing the committed receipt breaks verification", () => {
    expect(verifyComplianceReceipt(ComplianceReceiptSchema.parse(receipt)).valid).toBe(true);
    const edited = structuredClone(receipt);
    edited.results[0].summary = "Order allowed.";
    expect(verifyComplianceReceipt(ComplianceReceiptSchema.parse(edited)).valid).toBe(false);
  });
});
