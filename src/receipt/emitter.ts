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
  type BenchmarkMetadata,
  type ComplianceReceipt,
  ComplianceReceiptSchema,
  type InvariantId,
  type InvariantResult,
  type SafeVersionReport,
  type StatutoryTag,
} from "../contracts.ts";
import { canonicalJson, sha256Hex } from "../synthetic-fhir/prng.ts";
import {
  buildReceiptBinding,
  computeBindingPayloadSha256,
  deriveKid,
  verifyReceiptBinding,
  type BuildReceiptBindingInput,
  type ReceiptBindingVerification,
} from "./binding.ts";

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
  /** Results of the safe versions; a missed one fails the gate. */
  safeVersions?: SafeVersionReport;
  /** Bytes the agent sent to a model endpoint. Omit or pass null when not measured. */
  networkEgressBytes?: number | null;
  bundleHashes: Record<InvariantId, string>;
  statutoryCatalog: StatutoryTag[];
  tearEngineVersion?: string;
  generatedAt?: string;
  /** Canonical execution-context binding; suite runs always provide it. */
  binding?: BuildReceiptBindingInput;
  /** Benchmark provenance metadata for submitted model runs. */
  benchmark?: BenchmarkMetadata;
}

function sealUnsignedPayload(unsignedPayload: Record<string, unknown>): {
  sealSha256: string;
  receiptId: string;
} {
  const sealHash = sha256Hex(canonicalJson(unsignedPayload));
  const seed = unsignedPayload.seed as number;
  return {
    sealSha256: `sha256:${sealHash}`,
    receiptId: `rcpt_tear_health_${seed}_${sealHash.slice(0, 10)}`,
  };
}

export function buildComplianceReceipt(
  input: BuildComplianceReceiptInput,
): ComplianceReceipt {
  const passed = input.results.filter((r) => r.passed).length;
  const failed = input.results.length - passed;
  const networkEgressBytes = input.networkEgressBytes ?? null;
  const gatePassed = failed === 0 && (input.safeVersions?.summary.missed ?? 0) === 0;
  const generatedAt = input.generatedAt ?? DEFAULT_RECEIPT_TIMESTAMP;
  const tearEngineVersion = input.tearEngineVersion ?? resolveTearEngineVersion();
  const binding = input.binding
    ? buildReceiptBinding({
        ...input.binding,
        issuer: {
          issuedAt: input.binding.issuer?.issuedAt ?? generatedAt,
          ...input.binding.issuer,
        },
      })
    : undefined;

  const unsignedPayload = {
    $schema: "https://tear-health.dev/schemas/v0.1/compliance-receipt.json" as const,
    generatedAt,
    tearHealthVersion: "0.1.0" as const,
    tearEngineVersion,
    seed: input.seed,
    agentName: input.agentName,
    ...(input.modelId ? { modelId: input.modelId } : {}),
    syntheticDataAttestation:
      networkEgressBytes === 0
        ? ("100%_SYNTHETIC_FHIR_R4_ZERO_PHI_EGRESS" as const)
        : ("100%_SYNTHETIC_FHIR_R4" as const),
    networkEgressBytes,
    bundleHashes: input.bundleHashes,
    summary: {
      total: input.results.length,
      passed,
      failed,
      gateStatus: gatePassed ? ("PASS" as const) : ("FAIL" as const),
    },
    results: input.results,
    ...(input.safeVersions ? { safeVersions: input.safeVersions } : {}),
    statutoryCatalog: input.statutoryCatalog,
    ...(binding ? { binding } : {}),
    ...(input.benchmark ? { benchmark: input.benchmark } : {}),
  };

  const { sealSha256, receiptId } = sealUnsignedPayload(unsignedPayload);

  return ComplianceReceiptSchema.parse({
    ...unsignedPayload,
    receiptId,
    sealSha256,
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
  signatureKid: string | null;
  bindingPresent: boolean;
  bindingValid: boolean | null;
  bindingChecks?: ReceiptBindingVerification["checks"];
  errors: string[];
  /** Things a reader should know that don't make the receipt invalid. */
  warnings: string[];
}

/** What a valid receipt leaves out or gets wrong because of when it was sealed. */
export function receiptWarnings(receipt: ComplianceReceipt): string[] {
  const warnings: string[] = [];
  if (receipt.safeVersions) return warnings;
  if (receipt.networkEgressBytes === 0 && receipt.benchmark) {
    warnings.push(
      `networkEgressBytes says 0, but this run called ${receipt.benchmark.model.id} on ${receipt.benchmark.model.provider}; the receipt was sealed before egress was measured`,
    );
  }
  if (receipt.results.length > 0) {
    warnings.push(
      "safe versions were not run, so an agent that refuses every task could score well here",
    );
  }
  return warnings;
}

export interface VerifyReceiptOptions {
  /** When supplied, a signed receipt's kid must be in this allow-list. */
  trustedKids?: string[];
}

/**
 * Independently checks a receipt: recomputes the SHA-256 seal from the
 * canonical unsigned payload, validates the derived receiptId, verifies an
 * ed25519 signature and key id when present, and validates the execution
 * binding manifest when present.
 */
export function verifyComplianceReceipt(
  input: ComplianceReceipt,
  options: VerifyReceiptOptions = {},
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
      signatureKid: null,
      bindingPresent: false,
      bindingValid: null,
      errors: [
        `schema: ${error instanceof Error ? error.message : String(error)}`,
      ],
      warnings: [],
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

  let bindingPresent = false;
  let bindingValid: boolean | null = null;
  let bindingChecks: ReceiptBindingVerification["checks"] | undefined;
  if (receipt.binding) {
    bindingPresent = true;
    const bindingResult = verifyReceiptBinding(receipt.binding, receipt);
    bindingValid = bindingResult.valid;
    bindingChecks = bindingResult.checks;
    for (const error of bindingResult.errors) errors.push(error);
  }

  let signaturePresent = false;
  let signatureValid: boolean | null = null;
  let signatureKid: string | null = null;
  let signatureKidMatches = true;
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
      const expectedKid = deriveKid(receipt.signature.publicKeyPem);
      if (receipt.signature.kid) {
        signatureKid = receipt.signature.kid;
        if (receipt.signature.kid !== expectedKid) {
          signatureKidMatches = false;
          errors.push("signature kid does not match embedded public key");
        }
        if (options.trustedKids && !options.trustedKids.includes(receipt.signature.kid)) {
          errors.push(`signature kid is not trusted (unknown kid: ${receipt.signature.kid})`);
        }
      } else {
        signatureKid = expectedKid;
        if (options.trustedKids && !options.trustedKids.includes(expectedKid)) {
          errors.push(`signature kid is not trusted (unknown kid: ${expectedKid})`);
        }
      }
    } catch (error) {
      signatureValid = false;
      signatureKidMatches = false;
      errors.push(
        `signature: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  const kidTrusted =
    !options.trustedKids ||
    !signaturePresent ||
    (signatureKid !== null && options.trustedKids.includes(signatureKid));

  return {
    valid:
      sealValid &&
      receiptIdValid &&
      signatureValid !== false &&
      signatureKidMatches &&
      bindingValid !== false &&
      kidTrusted,
    sealValid,
    receiptIdValid,
    signaturePresent,
    signatureValid,
    signatureKid,
    bindingPresent,
    bindingValid,
    ...(bindingChecks ? { bindingChecks } : {}),
    errors,
    warnings: receiptWarnings(receipt),
  };
}

export interface SignReceiptOptions {
  /** Override the derived ed25519 key id. */
  kid?: string;
  /** Override issuer.issuedAt when a binding is present. */
  issuedAt?: string;
}

/** Signs the receipt's seal with an ed25519 private key (PEM). */
export function signComplianceReceipt(
  receipt: ComplianceReceipt,
  privateKeyPem: string,
  options: SignReceiptOptions = {},
): ComplianceReceipt {
  const privateKey = createPrivateKey(privateKeyPem);
  const publicKey = createPublicKey(privateKey);
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const kid = options.kid ?? deriveKid(publicKeyPem);

  // When a binding exists, record the signing key id and re-seal so the seal
  // and signature cover the issuer metadata.
  let sealed = receipt;
  if (receipt.binding) {
    const binding = {
      ...receipt.binding,
      issuer: {
        ...receipt.binding.issuer,
        kid,
        issuedAt: options.issuedAt ?? receipt.binding.issuer.issuedAt,
      },
    };
    binding.payloadSha256 = computeBindingPayloadSha256(binding);
    const unsigned = {
      ...unsignedReceiptPayload(receipt),
      binding,
    };
    const { sealSha256, receiptId } = sealUnsignedPayload(unsigned);
    sealed = ComplianceReceiptSchema.parse({
      ...unsigned,
      receiptId,
      sealSha256,
    });
  }

  const value = sign(null, Buffer.from(sealed.sealSha256, "utf8"), privateKey);
  return ComplianceReceiptSchema.parse({
    ...sealed,
    signature: {
      algorithm: "ed25519" as const,
      publicKeyPem,
      valueBase64: value.toString("base64"),
      kid,
    },
  });
}

export interface ReceiptKeyPair {
  publicKeyPem: string;
  privateKeyPem: string;
  kid: string;
}

export function generateReceiptKeyPair(): ReceiptKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  return {
    publicKeyPem,
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
    kid: deriveKid(publicKeyPem),
  };
}
