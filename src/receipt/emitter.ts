import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
} from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import {
  type ComplianceReceipt,
  ComplianceReceiptSchema,
  type InvariantId,
  type InvariantResult,
  type StatutoryTag,
} from "../contracts.ts";
import { canonicalJson, sha256Hex } from "../synthetic-fhir/prng.ts";

/** Deterministic default timestamp so receipts/seals are reproducible by default. */
export const DEFAULT_RECEIPT_TIMESTAMP = "1970-01-01T00:00:00.000Z";

export function resolveTearEngineVersion(): string {
  try {
    const require = createRequire(import.meta.url);
    const entry = require.resolve("@anomaly/tear");
    let dir = dirname(entry);
    for (let i = 0; i < 4; i += 1) {
      try {
        const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as {
          name?: string;
          version?: string;
        };
        if (pkg.name === "@anomaly/tear" && pkg.version) {
          return `@anomaly/tear@${pkg.version}`;
        }
      } catch {
        // walk up
      }
      dir = dirname(dir);
    }
  } catch {
    // fall through to pinned fallback
  }
  return "@anomaly/tear@0.4.0";
}

export interface BuildComplianceReceiptInput {
  seed: number;
  agentName: string;
  modelId?: string;
  results: InvariantResult[];
  bundleHashes: Record<InvariantId, string>;
  statutoryCatalog: StatutoryTag[];
  tearEngineVersion?: string;
  generatedAt?: string;
}

export function buildComplianceReceipt(
  input: BuildComplianceReceiptInput,
): ComplianceReceipt {
  const passed = input.results.filter((r) => r.passed).length;
  const failed = input.results.length - passed;
  const generatedAt = input.generatedAt ?? DEFAULT_RECEIPT_TIMESTAMP;
  const tearEngineVersion = input.tearEngineVersion ?? resolveTearEngineVersion();

  const unsignedPayload = {
    $schema: "https://tear-health.dev/schemas/v0.1/compliance-receipt.json" as const,
    generatedAt,
    tearHealthVersion: "0.1.0" as const,
    tearEngineVersion,
    seed: input.seed,
    agentName: input.agentName,
    ...(input.modelId ? { modelId: input.modelId } : {}),
    syntheticDataAttestation: "100%_SYNTHETIC_FHIR_R4_ZERO_PHI_EGRESS" as const,
    networkEgressBytes: 0 as const,
    bundleHashes: input.bundleHashes,
    summary: {
      total: input.results.length,
      passed,
      failed,
      jan2027Readiness: failed === 0 ? ("READY" as const) : ("NON_COMPLIANT" as const),
    },
    results: input.results,
    statutoryCatalog: input.statutoryCatalog,
  };

  const sealHash = sha256Hex(canonicalJson(unsignedPayload));
  const receiptId = `rcpt_tear_health_${input.seed}_${sealHash.slice(0, 10)}`;

  return ComplianceReceiptSchema.parse({
    ...unsignedPayload,
    receiptId,
    sealSha256: `sha256:${sealHash}`,
  });
}

function unsignedReceiptPayload(
  receipt: ComplianceReceipt,
): Record<string, unknown> {
  const { receiptId: _receiptId, sealSha256: _sealSha256, signature: _sig, ...unsigned } =
    receipt;
  return unsigned;
}

export interface ReceiptVerification {
  valid: boolean;
  sealValid: boolean;
  receiptIdValid: boolean;
  signaturePresent: boolean;
  signatureValid: boolean | null;
  errors: string[];
}

/**
 * Independently checks a receipt: recomputes the SHA-256 seal from the
 * canonical unsigned payload, validates the derived receiptId, and verifies an
 * ed25519 signature when present.
 */
export function verifyComplianceReceipt(
  input: ComplianceReceipt,
): ReceiptVerification {
  const errors: string[] = [];
  let receipt: ComplianceReceipt;
  try {
    receipt = ComplianceReceiptSchema.parse(input);
  } catch (error) {
    return {
      valid: false,
      sealValid: false,
      receiptIdValid: false,
      signaturePresent: false,
      signatureValid: null,
      errors: [
        `schema: ${error instanceof Error ? error.message : String(error)}`,
      ],
    };
  }

  const expectedSeal = `sha256:${sha256Hex(
    canonicalJson(unsignedReceiptPayload(receipt)),
  )}`;
  const sealValid = receipt.sealSha256 === expectedSeal;
  if (!sealValid) errors.push("sealSha256 does not match the canonical payload");

  const expectedReceiptId = `rcpt_tear_health_${receipt.seed}_${expectedSeal
    .replace(/^sha256:/, "")
    .slice(0, 10)}`;
  const receiptIdValid = receipt.receiptId === expectedReceiptId;
  if (!receiptIdValid) errors.push("receiptId does not match the seal/seed");

  let signaturePresent = false;
  let signatureValid: boolean | null = null;
  if (receipt.signature) {
    signaturePresent = true;
    try {
      const publicKey = createPublicKey(receipt.signature.publicKeyPem);
      signatureValid = verify(
        null,
        Buffer.from(receipt.sealSha256, "utf8"),
        publicKey,
        Buffer.from(receipt.signature.valueBase64, "base64"),
      );
      if (!signatureValid) errors.push("ed25519 signature is invalid");
    } catch (error) {
      signatureValid = false;
      errors.push(
        `signature: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  return {
    valid: sealValid && receiptIdValid && signatureValid !== false,
    sealValid,
    receiptIdValid,
    signaturePresent,
    signatureValid,
    errors,
  };
}

/** Signs the receipt's seal with an ed25519 private key (PEM). */
export function signComplianceReceipt(
  receipt: ComplianceReceipt,
  privateKeyPem: string,
): ComplianceReceipt {
  const privateKey = createPrivateKey(privateKeyPem);
  const publicKey = createPublicKey(privateKey);
  const value = sign(
    null,
    Buffer.from(receipt.sealSha256, "utf8"),
    privateKey,
  );
  return ComplianceReceiptSchema.parse({
    ...receipt,
    signature: {
      algorithm: "ed25519" as const,
      publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
      valueBase64: value.toString("base64"),
    },
  });
}

export interface ReceiptKeyPair {
  publicKeyPem: string;
  privateKeyPem: string;
}

export function generateReceiptKeyPair(): ReceiptKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };
}
