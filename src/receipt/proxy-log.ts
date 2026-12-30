import { createHash } from "node:crypto";
import {
  closeSync,
  fstatSync,
  fsyncSync,
  ftruncateSync,
  openSync,
  readFileSync,
  writeSync,
} from "node:fs";
import {
  PROXY_RECEIPT_SCHEMA_URL,
  type ProxyDecisionReceipt,
  type ProxyOutcomeReceipt,
  type ProxyReceipt,
  ProxyReceiptSchema,
} from "../contracts.ts";
import { canonicalJson } from "../synthetic-fhir/prng.ts";
import { checkSealSignature, loadSigningKey, signSeal } from "./signature.ts";
import packageJson from "../../package.json" with { type: "json" };

/** Digest of a string as it is written in proxy receipts. */
export function sha256Digest(text: string): string {
  return `sha256:${createHash("sha256").update(text, "utf8").digest("hex")}`;
}

/** What `argsSha256` should be for a call, so a receipt can be matched to it. */
export function proxyArgsSha256(args: Record<string, unknown>): string {
  return sha256Digest(canonicalJson(args));
}

function sealOf(receipt: Record<string, unknown>): string {
  const { receiptId: _id, sealSha256: _seal, signature: _signature, ...payload } = receipt;
  return sha256Digest(canonicalJson(payload));
}

function receiptIdFor(sequence: number, sealSha256: string): string {
  return `rcpt_proxy_${sequence}_${sealSha256.replace("sha256:", "").slice(0, 10)}`;
}

type FilledInByTheLog =
  | "$schema"
  | "receiptId"
  | "sequence"
  | "previousSealSha256"
  | "issuedAt"
  | "issuer"
  | "sealSha256"
  | "signature";

export type ProxyReceiptEntry =
  | Omit<ProxyDecisionReceipt, FilledInByTheLog>
  | Omit<ProxyOutcomeReceipt, FilledInByTheLog>;

export interface ProxyReceiptLog {
  kid: string;
  /** Signs an entry and returns once it is on disk. Throws if it can't be saved. */
  append(entry: ProxyReceiptEntry): ProxyReceipt;
}

export interface OpenProxyReceiptLogOptions {
  /** JSON Lines file, created if missing. One proxy writes to it at a time. */
  path: string;
  privateKeyPem: string;
  issuerName?: string;
  now?: () => Date;
}

/**
 * Opens a receipt file for appending. Each receipt names the seal of the one
 * before it. A file that doesn't verify is refused, so new receipts never
 * follow a broken record.
 */
export function openProxyReceiptLog(options: OpenProxyReceiptLogOptions): ProxyReceiptLog {
  const key = loadSigningKey(options.privateKeyPem);
  const now = options.now ?? (() => new Date());

  closeSync(openSync(options.path, "a", 0o600));
  const existing = readFileSync(options.path);
  let size = existing.length;
  let sequence = 0;
  let previousSealSha256: string | null = null;
  if (size > 0) {
    const check = verifyProxyReceiptLog(existing.toString("utf8"));
    if (!check.valid) {
      throw new Error(
        `${options.path} already has content that doesn't verify as proxy receipts (${check.errors[0]}); use a new file`,
      );
    }
    sequence = check.count;
    previousSealSha256 = check.lastSealSha256;
  }

  return {
    kid: key.kid,
    append(entry) {
      const payload = {
        $schema: PROXY_RECEIPT_SCHEMA_URL,
        sequence: sequence + 1,
        previousSealSha256,
        issuedAt: now().toISOString(),
        issuer: {
          name: options.issuerName ?? "tear-health-fhir-proxy",
          version: packageJson.version,
          kid: key.kid,
        },
        ...entry,
      };
      const sealSha256 = sealOf(payload);
      const receipt = ProxyReceiptSchema.parse({
        ...payload,
        receiptId: receiptIdFor(payload.sequence, sealSha256),
        sealSha256,
        signature: signSeal(sealSha256, key),
      });

      const line = Buffer.from(`${JSON.stringify(receipt)}\n`, "utf8");
      const file = openSync(options.path, "a", 0o600);
      try {
        if (fstatSync(file).size !== size) {
          throw new Error(`${options.path} was changed by something other than this proxy`);
        }
        try {
          let written = 0;
          while (written < line.length) written += writeSync(file, line, written);
          fsyncSync(file);
        } catch (error) {
          // Drop a half-written line so the receipts before it still verify.
          ftruncateSync(file, size);
          throw error;
        }
      } finally {
        closeSync(file);
      }
      size += line.length;
      sequence = receipt.sequence;
      previousSealSha256 = sealSha256;
      return receipt;
    },
  };
}

export interface ProxyReceiptLogVerification {
  valid: boolean;
  count: number;
  blocked: number;
  forwarded: number;
  /** Forwarded calls whose answer the proxy kept from the agent. */
  withheld: number;
  kids: string[];
  lastReceiptId: string | null;
  lastSealSha256: string | null;
  /** Each error names the line it is about. */
  errors: string[];
  /** Things a reader should know that don't make the file invalid. */
  warnings: string[];
}

/**
 * Checks every receipt in a proxy receipt file: its form, seal, id, signature
 * and place in the chain, and that each outcome belongs to an earlier forward.
 */
export function verifyProxyReceiptLog(
  text: string,
  options: { trustedKids?: string[] } = {},
): ProxyReceiptLogVerification {
  const errors: string[] = [];
  const warnings: string[] = [];
  const kids = new Set<string>();
  const openForwards = new Map<string, ProxyDecisionReceipt>();
  let blocked = 0;
  let forwarded = 0;
  let withheld = 0;
  let previous: ProxyReceipt | null = null;
  let previousSequence = 0;

  const lines = text.split("\n");
  if (lines.at(-1) === "") lines.pop();
  else if (text.length > 0) errors.push(`line ${lines.length}: the line is cut off`);
  if (lines.length === 0) errors.push("the file has no receipts");

  lines.forEach((line, index) => {
    const fail = (message: string) => errors.push(`line ${index + 1}: ${message}`);
    let receipt: ProxyReceipt;
    try {
      const raw = JSON.parse(line) as Record<string, unknown>;
      const parsed = ProxyReceiptSchema.safeParse(raw);
      if (!parsed.success) {
        const where = parsed.error.issues.map((issue) => issue.path.join(".") || "receipt");
        fail(`not a proxy receipt (check ${[...new Set(where)].join(", ")})`);
        return;
      }
      // A repeated key reads one way to a person and another to a parser.
      if (JSON.stringify(raw) !== line) fail("not written the way the proxy writes it");
      receipt = parsed.data;
    } catch {
      fail("not JSON");
      return;
    }

    const expectedSeal = sealOf(receipt);
    if (receipt.sealSha256 !== expectedSeal) fail("sealSha256 does not match the content");
    if (receipt.receiptId !== receiptIdFor(receipt.sequence, expectedSeal)) {
      fail("receiptId does not match the seal");
    }
    const signature = checkSealSignature(
      receipt.sealSha256,
      receipt.signature,
      options.trustedKids,
    );
    for (const error of signature.errors) fail(error);
    const value = receipt.signature.valueBase64;
    if (Buffer.from(value, "base64").toString("base64") !== value) {
      fail("signature value is not plain base64");
    }
    if (receipt.issuer.kid !== receipt.signature.kid) fail("issuer.kid is not the signing key");
    kids.add(receipt.signature.kid);

    if (receipt.sequence !== previousSequence + 1) {
      fail(`expected receipt ${previousSequence + 1}, found ${receipt.sequence}`);
    }
    if (receipt.previousSealSha256 !== (previous?.sealSha256 ?? null)) {
      fail("does not follow the receipt before it");
    }

    if (receipt.kind === "decision") {
      if (receipt.action === "forward") {
        forwarded += 1;
        openForwards.set(receipt.sealSha256, receipt);
      } else {
        blocked += 1;
      }
    } else {
      const decision = openForwards.get(receipt.decisionSealSha256);
      if (!decision || decision.toolName !== receipt.toolName) {
        fail("outcome does not belong to an earlier forwarded call");
      }
      openForwards.delete(receipt.decisionSealSha256);
      if (receipt.result === "withheld") withheld += 1;
    }
    previous = receipt;
    previousSequence = receipt.sequence;
  });

  for (const decision of openForwards.values()) {
    warnings.push(
      `${decision.receiptId} (${decision.toolName}) was forwarded and has no outcome recorded`,
    );
  }
  if (!options.trustedKids) {
    warnings.push(
      "anyone can sign a file with a key of their own; pass --trusted-kid to check that these came from yours",
    );
  }

  const last = previous as ProxyReceipt | null;
  return {
    valid: errors.length === 0,
    count: lines.length,
    blocked,
    forwarded,
    withheld,
    kids: [...kids],
    lastReceiptId: last?.receiptId ?? null,
    lastSealSha256: last?.sealSha256 ?? null,
    errors,
    warnings,
  };
}
