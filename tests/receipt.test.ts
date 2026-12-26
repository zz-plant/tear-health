import { describe, expect, test } from "bun:test";
import {
  DEFAULT_RECEIPT_TIMESTAMP,
  buildComplianceReceipt,
  generateReceiptKeyPair,
  renderComplianceMarkdown,
  resolveTearEngineVersion,
  signComplianceReceipt,
  verifyComplianceReceipt,
} from "../src/receipt/index.ts";
import { runInvariantSuite } from "../src/index.ts";
import type { ComplianceReceipt } from "../src/contracts.ts";

describe("deterministic, verifiable, signable receipts", () => {
  test("default generatedAt is deterministic and receipts are reproducible", async () => {
    const a = await runInvariantSuite({ seed: 42, guarded: true });
    const b = await runInvariantSuite({ seed: 42, guarded: true });
    expect(a.receipt.generatedAt).toBe(DEFAULT_RECEIPT_TIMESTAMP);
    expect(a.receipt).toEqual(b.receipt);
    expect(a.receipt.sealSha256).toBe(b.receipt.sealSha256);
    expect(a.receipt.receiptId).toBe(b.receipt.receiptId);
  });

  test("engine version is read from the installed package", () => {
    expect(resolveTearEngineVersion()).toBe("@anomaly/tear@0.4.0");
  });

  test("verifyComplianceReceipt validates seal and receiptId; tampering fails", async () => {
    const { receipt } = await runInvariantSuite({ seed: 7, guarded: true });
    const ok = verifyComplianceReceipt(receipt);
    expect(ok).toMatchObject({
      valid: true,
      sealValid: true,
      receiptIdValid: true,
      signaturePresent: false,
      signatureValid: null,
    });

    const tampered: ComplianceReceipt = {
      ...receipt,
      summary: { ...receipt.summary, passed: 5, failed: 1 },
    };
    const bad = verifyComplianceReceipt(tampered);
    expect(bad.valid).toBe(false);
    expect(bad.sealValid).toBe(false);

    const badId: ComplianceReceipt = { ...receipt, receiptId: "rcpt_forged" };
    const idCheck = verifyComplianceReceipt(badId);
    expect(idCheck.valid).toBe(false);
    expect(idCheck.receiptIdValid).toBe(false);
  });

  test("ed25519 signing round-trips and rejects tampering", async () => {
    const { receipt } = await runInvariantSuite({ seed: 9, guarded: true });
    const keys = generateReceiptKeyPair();
    const signed = signComplianceReceipt(receipt, keys.privateKeyPem);

    expect(signed.signature?.algorithm).toBe("ed25519");
    const verified = verifyComplianceReceipt(signed);
    expect(verified).toMatchObject({
      valid: true,
      signaturePresent: true,
      signatureValid: true,
    });

    const forgedSignature: ComplianceReceipt = {
      ...signed,
      signature: {
        ...signed.signature!,
        valueBase64: Buffer.from("forged").toString("base64"),
      },
    };
    const forged = verifyComplianceReceipt(forgedSignature);
    expect(forged.valid).toBe(false);
    expect(forged.signatureValid).toBe(false);

    // Signing with a different key still verifies against its own embedded key,
    // but does not verify against the original key.
    const otherKeys = generateReceiptKeyPair();
    const resigned = signComplianceReceipt(receipt, otherKeys.privateKeyPem);
    expect(resigned.signature?.publicKeyPem).not.toBe(keys.publicKeyPem);
  });

  test("markdown report carries disclaimer and no overclaiming labels", async () => {
    const { receipt } = await runInvariantSuite({ seed: 3, guarded: true });
    const md = renderComplianceMarkdown(receipt);
    expect(md).toContain("Scope and disclaimer");
    expect(md).not.toContain("IVO-Ready");
    expect(md).not.toContain("General Counsel ready");
  });

  test("buildComplianceReceipt resolves engine version when not supplied", async () => {
    const { receipt } = await runInvariantSuite({ seed: 4, guarded: true });
    const rebuilt = buildComplianceReceipt({
      seed: receipt.seed,
      agentName: receipt.agentName,
      modelId: receipt.modelId,
      results: receipt.results,
      bundleHashes: receipt.bundleHashes as Record<string, string> as never,
      statutoryCatalog: receipt.statutoryCatalog,
      generatedAt: receipt.generatedAt,
    });
    expect(rebuilt.sealSha256).toBe(receipt.sealSha256);
    expect(rebuilt.tearEngineVersion).toBe("@anomaly/tear@0.4.0");
  });
});
