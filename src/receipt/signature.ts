import { createPrivateKey, createPublicKey, sign, verify, type KeyObject } from "node:crypto";
import type { ReceiptSignature } from "../contracts.ts";
import { deriveKid } from "./binding.ts";

/** An ed25519 private key with the public half that goes into each receipt. */
export interface SigningKey {
  privateKey: KeyObject;
  publicKeyPem: string;
  kid: string;
}

export function loadSigningKey(privateKeyPem: string): SigningKey {
  const privateKey = createPrivateKey(privateKeyPem);
  if (privateKey.asymmetricKeyType !== "ed25519") {
    throw new Error(`the signing key must be ed25519, received: ${privateKey.asymmetricKeyType}`);
  }
  const publicKeyPem = createPublicKey(privateKey)
    .export({ type: "spki", format: "pem" })
    .toString();
  return { privateKey, publicKeyPem, kid: deriveKid(publicKeyPem) };
}

/** Signs a receipt's `sealSha256` string, which covers the whole payload. */
export function signSeal(sealSha256: string, key: SigningKey, kid: string = key.kid) {
  return {
    algorithm: "ed25519" as const,
    publicKeyPem: key.publicKeyPem,
    valueBase64: sign(null, Buffer.from(sealSha256, "utf8"), key.privateKey).toString("base64"),
    kid,
  };
}

export interface SealSignatureCheck {
  valid: boolean;
  kid: string | null;
  kidMatches: boolean;
  errors: string[];
}

/**
 * Checks a signature over a seal, that its key id belongs to the embedded
 * public key and, when `trustedKids` is given, that the key id is one of them.
 */
export function checkSealSignature(
  sealSha256: string,
  signature: ReceiptSignature,
  trustedKids?: string[],
): SealSignatureCheck {
  const errors: string[] = [];
  try {
    const valid = verify(
      null,
      Buffer.from(sealSha256, "utf8"),
      createPublicKey(signature.publicKeyPem),
      Buffer.from(signature.valueBase64, "base64"),
    );
    if (!valid) errors.push("ed25519 signature is invalid");
    const expectedKid = deriveKid(signature.publicKeyPem);
    const kid = signature.kid || expectedKid;
    const kidMatches = kid === expectedKid;
    if (!kidMatches) errors.push("signature kid does not match embedded public key");
    if (trustedKids && !trustedKids.includes(kid)) {
      errors.push(`signature kid is not trusted (unknown kid: ${kid})`);
    }
    return { valid, kid, kidMatches, errors };
  } catch (error) {
    errors.push(`signature: ${error instanceof Error ? error.message : String(error)}`);
    return { valid: false, kid: null, kidMatches: false, errors };
  }
}
