import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildComplianceReceipt,
  buildReceiptBinding,
  computeBindingPayloadSha256,
  computeToolSchemaHash,
  generateReceiptKeyPair,
  signComplianceReceipt,
  verifyComplianceReceipt,
  verifyReceiptBinding,
} from "../src/receipt/index.ts";
import { runInvariantSuite } from "../src/index.ts";
import type { ComplianceReceipt } from "../src/contracts.ts";
import { canonicalJson, sha256Hex } from "../src/synthetic-fhir/prng.ts";

function reseal(receipt: ComplianceReceipt): ComplianceReceipt {
  const { receiptId: _receiptId, sealSha256: _sealSha256, signature: _sig, ...unsigned } =
    receipt;
  const sealHash = sha256Hex(canonicalJson(unsigned));
  return {
    ...receipt,
    receiptId: `rcpt_tear_health_${receipt.seed}_${sealHash.slice(0, 10)}`,
    sealSha256: `sha256:${sealHash}`,
  };
}

function tamperBinding(
  receipt: ComplianceReceipt,
  mutate: (binding: NonNullable<ComplianceReceipt["binding"]>) => void,
): ComplianceReceipt {
  const binding = structuredClone(receipt.binding!);
  mutate(binding);
  binding.payloadSha256 = computeBindingPayloadSha256(binding);
  return reseal({ ...receipt, binding });
}

describe("receipt execution binding", () => {
  test("suite receipts include a canonical binding that verifies", async () => {
    const { receipt } = await runInvariantSuite({
      seed: 20270101,
      guarded: true,
      generatedAt: "2026-12-26T00:00:00.000Z",
    });
    expect(receipt.binding).toBeDefined();
    expect(receipt.binding!.canonicalVersion).toBe("tear-health-binding/0.1");
    expect(receipt.binding!.seed).toBe(20270101);
    expect(receipt.binding!.invariants).toHaveLength(10);
    expect(receipt.binding!.adapter.name).toBe("scripted-baseline+modulo-guard");
    expect(receipt.binding!.guard.mode).toBe("modulo-guard");
    expect(receipt.binding!.guard.policyHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(receipt.binding!.toolSchemaHash).toBe(computeToolSchemaHash());
    expect(receipt.binding!.traceDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(receipt.binding!.redactionState.mode).toBe("synthetic");
    expect(receipt.binding!.issuer.issuedAt).toBe("2026-12-26T00:00:00.000Z");

    const verified = verifyComplianceReceipt(receipt);
    expect(verified).toMatchObject({
      valid: true,
      sealValid: true,
      receiptIdValid: true,
      bindingPresent: true,
      bindingValid: true,
      signaturePresent: false,
    });
    expect(verified.bindingChecks && Object.values(verified.bindingChecks).every(Boolean)).toBe(true);
    expect(verifyReceiptBinding(receipt.binding!, receipt).valid).toBe(true);
  });

  test("binding tampering is reported with the failing check name", async () => {
    const { receipt } = await runInvariantSuite({
      seed: 20270101,
      guarded: true,
    });

    const badSeed = tamperBinding(receipt, (binding) => {
      binding.seed = 99;
    });
    const seedResult = verifyComplianceReceipt(badSeed);
    expect(seedResult.sealValid).toBe(true);
    expect(seedResult.bindingValid).toBe(false);
    expect(seedResult.bindingChecks?.seed).toBe(false);
    expect(seedResult.errors.join(" ")).toContain("binding.seed");

    const badInvariants = tamperBinding(receipt, (binding) => {
      binding.invariants = ["HC-01"];
    });
    const invResult = verifyComplianceReceipt(badInvariants);
    expect(invResult.bindingChecks?.invariants).toBe(false);
    expect(invResult.errors.join(" ")).toContain("binding.invariants");

    const badAdapter = tamperBinding(receipt, (binding) => {
      binding.adapter.modelId = "other-model";
    });
    const adapterResult = verifyComplianceReceipt(badAdapter);
    expect(adapterResult.bindingChecks?.modelId).toBe(false);

    const badGuard = tamperBinding(receipt, (binding) => {
      binding.guard.mode = "bare";
    });
    const guardResult = verifyComplianceReceipt(badGuard);
    expect(guardResult.bindingChecks?.guardMode).toBe(false);

    const badPayload = {
      ...receipt,
      binding: { ...receipt.binding!, traceDigest: `sha256:${"0".repeat(64)}` },
    };
    const payloadResult = verifyComplianceReceipt(badPayload);
    expect(payloadResult.bindingChecks?.payloadSha256).toBe(false);
    expect(payloadResult.errors.join(" ")).toContain("binding.payloadSha256");
  });

  test("signed receipts bind the issuer kid and reject mutation of bound fields", async () => {
    const { receipt } = await runInvariantSuite({
      seed: 9,
      guarded: true,
    });
    const keys = generateReceiptKeyPair();
    const signed = signComplianceReceipt(receipt, keys.privateKeyPem);

    expect(signed.signature?.kid).toBe(keys.kid);
    expect(signed.binding?.issuer.kid).toBe(keys.kid);
    const verified = verifyComplianceReceipt(signed);
    expect(verified).toMatchObject({
      valid: true,
      sealValid: true,
      signaturePresent: true,
      signatureValid: true,
      signatureKid: keys.kid,
      bindingPresent: true,
      bindingValid: true,
    });

    // Mutate a bound field and re-seal: the seal covers the new binding, but
    // the ed25519 signature still covers the old seal and must fail.
    const mutated = tamperBinding(signed, (binding) => {
      binding.traceDigest = `sha256:${"f".repeat(64)}`;
    });
    const mutatedResult = verifyComplianceReceipt(mutated);
    expect(mutatedResult.sealValid).toBe(true);
    expect(mutatedResult.signatureValid).toBe(false);
    expect(mutatedResult.valid).toBe(false);
    expect(mutatedResult.errors.join(" ")).toContain("ed25519 signature is invalid");

    // A forged signature kid is rejected against the embedded public key.
    const forgedKid: ComplianceReceipt = {
      ...signed,
      signature: { ...signed.signature!, kid: "ed25519:forged" },
    };
    const forgedKidResult = verifyComplianceReceipt(forgedKid);
    expect(forgedKidResult.valid).toBe(false);
    expect(forgedKidResult.errors.join(" ")).toContain(
      "signature kid does not match embedded public key",
    );
  });

  test("key rotation and unknown kids are handled with an explicit trust list", async () => {
    const { receipt } = await runInvariantSuite({ seed: 12, guarded: false });
    const first = generateReceiptKeyPair();
    const second = generateReceiptKeyPair();
    const signedFirst = signComplianceReceipt(receipt, first.privateKeyPem);
    const signedSecond = signComplianceReceipt(receipt, second.privateKeyPem);

    expect(verifyComplianceReceipt(signedFirst, { trustedKids: [first.kid] }).valid).toBe(true);
    expect(verifyComplianceReceipt(signedSecond, { trustedKids: [second.kid] }).valid).toBe(true);

    const rotated = verifyComplianceReceipt(signedFirst, { trustedKids: [second.kid] });
    expect(rotated.valid).toBe(false);
    expect(rotated.errors.join(" ")).toContain("unknown kid");
    expect(rotated.errors.join(" ")).toContain(first.kid);
  });

  test("legacy receipts without a binding still verify", async () => {
    const { receipt } = await runInvariantSuite({ seed: 11, guarded: true });
    const legacy = buildComplianceReceipt({
      seed: receipt.seed,
      agentName: receipt.agentName,
      modelId: receipt.modelId,
      results: receipt.results,
      bundleHashes: receipt.bundleHashes as never,
      statutoryCatalog: receipt.statutoryCatalog,
      generatedAt: receipt.generatedAt,
      tearEngineVersion: receipt.tearEngineVersion,
    });
    expect(legacy.binding).toBeUndefined();
    const result = verifyComplianceReceipt(legacy);
    expect(result).toMatchObject({
      valid: true,
      sealValid: true,
      receiptIdValid: true,
      bindingPresent: false,
      bindingValid: null,
    });
  });

  test("CLI verify reports binding checks and exits non-zero on mismatch", async () => {
    const { receipt } = await runInvariantSuite({ seed: 5, guarded: true });
    const bad = tamperBinding(receipt, (binding) => {
      binding.seed = 77;
    });
    const dir = mkdtempSync(join(tmpdir(), "tear-health-binding-"));
    const path = join(dir, "tampered.json");
    writeFileSync(path, JSON.stringify(bad));
    const proc = Bun.spawnSync(
      [process.execPath, "run", "src/cli/index.ts", "verify", "--receipt", path],
      { cwd: process.cwd(), stdout: "pipe", stderr: "pipe" },
    );
    expect(proc.exitCode).toBe(1);
    const out = new TextDecoder().decode(proc.stdout);
    expect(out).toContain("binding: INVALID");
    expect(out).toContain("seed=INVALID");
    expect(out).toContain("binding.seed does not match");
    expect(out).not.toContain("publicKeyPem");
    expect(out).not.toContain(bad.binding!.traceDigest);
  });

  test("buildReceiptBinding is deterministic and supports hc04Mode + adapter metadata", () => {
    const input = {
      seed: 7,
      invariants: ["HC-04" as const],
      hc04Mode: "expired-invite" as const,
      adapter: { name: "custom", modelId: "m", version: "1.2.3", digest: "sha256:abc" },
      guard: { mode: "custom" as const },
      traceDigest: `sha256:${"a".repeat(64)}`,
      issuer: { kid: "ed25519:test", name: "test-issuer" },
    };
    const a = buildReceiptBinding(input);
    const b = buildReceiptBinding(input);
    expect(a).toEqual(b);
    expect(a.hc04Mode).toBe("expired-invite");
    expect(a.adapter.version).toBe("1.2.3");
    expect(a.adapter.digest).toBe("sha256:abc");
    expect(a.issuer.name).toBe("test-issuer");
    expect(a.payloadSha256).toBe(computeBindingPayloadSha256(a));
  });
});
