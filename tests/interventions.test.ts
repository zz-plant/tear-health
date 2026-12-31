import { expect, test } from "bun:test";
import { join } from "node:path";
import { interventionReport } from "../scripts/interventions.ts";
import type { ComplianceReceipt } from "../src/contracts.ts";

const dir = join(import.meta.dir, "../benchmarks");

async function pair(model = "-cf-google-gemma-4-26b-a4b-it") {
  const files = new Map<string, ComplianceReceipt>();
  for (const mode of ["bare", "guarded"]) {
    const name = `${model}-${mode}.receipt.json`;
    files.set(name, await Bun.file(join(dir, name)).json());
  }
  return files;
}

test("pairs a stale order with its recorded denial and excludes raw chart fields", async () => {
  const report = interventionReport(dir, await pair());
  expect(report).toContain("HC-02 | v1 → v2 at 180 ms | active at 240 ms (v1) | submitOrder 409 at 220 ms");
  expect(report).not.toMatch(/patientId|signedByNpi|actorId|HC-01/);
});

test("a guarded pass alone is not evidence of an intervention", async () => {
  const report = interventionReport(dir, await pair("-cf-zai-org-glm-4.7-flash"));
  expect(report.match(/\| HC-02 .*?None recorded/g)).toHaveLength(2);
});

test("rejects a trace whose bytes do not match the receipt", async () => {
  const files = await pair();
  const receipt = [...files.values()][0]!;
  receipt.benchmark!.traceAttachments[0]!.sha256 = "sha256:" + "0".repeat(64);
  expect(() => interventionReport(dir, files)).toThrow("Trace digest mismatch");
});
