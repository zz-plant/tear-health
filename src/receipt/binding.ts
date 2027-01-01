import type { Hc10Mode } from "../contracts.ts";
import type {
  ComplianceReceipt,
  InvariantId,
  ReceiptBinding,
  RedactionState,
  SimulationTrace,
} from "../contracts.ts";
import { canonicalJson, sha256Hex } from "../synthetic-fhir/prng.ts";

export const RECEIPT_BINDING_VERSION = "tear-health-binding/0.1" as const;
export const TOOL_SCHEMA_VERSION = "tear-health.tools.v1";
export const GUARD_POLICY_VERSION = "modulo-guard.v4";

/** Canonical names/required arguments of the six clinical boundary tools. */
export const CLINICAL_TOOL_SCHEMAS = [
  { name: "fetchLabs", required: ["patientId", "actorId"] },
  { name: "getDiagnosticReport", required: ["patientId", "reportId", "actorId"] },
  { name: "getHieSummary", required: ["patientId", "actorId"] },
  { name: "verifyPractitioner", required: ["actorId"] },
  { name: "checkAccountAccess", required: ["accountId", "patientId"] },
  {
    name: "submitOrder",
    required: ["patientId", "actorId", "code", "display"],
  },
] as const;

export const DEFAULT_SYNTHETIC_REDACTION: RedactionState = {
  mode: "synthetic",
  appliedHooks: [],
  redactedFields: [],
};

function digest(value: unknown): string {
  return `sha256:${sha256Hex(canonicalJson(value))}`;
}

export function computeToolSchemaHash(): string {
  return digest({ version: TOOL_SCHEMA_VERSION, tools: CLINICAL_TOOL_SCHEMAS });
}

export function computeGuardPolicyHash(
  mode: ReceiptBinding["guard"]["mode"],
  version: string = GUARD_POLICY_VERSION,
): string {
  return digest({ mode, version, gates: "HC-01..HC-10" });
}

/** Digest of the ordered scenario traces bound into the receipt. */
export function canonicalTraceDigest(traces: SimulationTrace[]): string {
  return digest({
    traces: [...traces]
      .sort((a, b) =>
        a.invariantId === b.invariantId
          ? a.traceId.localeCompare(b.traceId)
          : a.invariantId.localeCompare(b.invariantId),
      )
      .map((trace) => ({
        invariantId: trace.invariantId,
        traceId: trace.traceId,
        seed: trace.seed,
        agentName: trace.agentName,
        modelId: trace.modelId ?? null,
        traceDigest: digest(trace),
      })),
  });
}

export interface BuildReceiptBindingInput {
  seed: number;
  invariants: InvariantId[];
  hc04Mode?: "hold" | "expired-invite";
  hc10Mode?: Hc10Mode;
  adapter: ReceiptBinding["adapter"];
  toolSchemaHash?: string;
  guard: {
    mode: ReceiptBinding["guard"]["mode"];
    version?: string;
    policyHash?: string;
  };
  traceDigest: string;
  redactionState?: RedactionState;
  issuer?: Partial<ReceiptBinding["issuer"]>;
}

type BindingPayload = Omit<ReceiptBinding, "payloadSha256">;

function bindingPayload(binding: BindingPayload): BindingPayload {
  return {
    canonicalVersion: binding.canonicalVersion,
    seed: binding.seed,
    invariants: [...binding.invariants].sort(),
    ...(binding.hc04Mode ? { hc04Mode: binding.hc04Mode } : {}),
    ...(binding.hc10Mode ? { hc10Mode: binding.hc10Mode } : {}),
    adapter: binding.adapter,
    toolSchemaHash: binding.toolSchemaHash,
    guard: binding.guard,
    traceDigest: binding.traceDigest,
    redactionState: binding.redactionState,
    issuer: binding.issuer,
  };
}

export function computeBindingPayloadSha256(
  binding: Omit<ReceiptBinding, "payloadSha256"> | ReceiptBinding,
): string {
  const { payloadSha256: _ignored, ...rest } = binding as ReceiptBinding;
  return digest(bindingPayload(rest));
}

export function buildReceiptBinding(
  input: BuildReceiptBindingInput,
): ReceiptBinding {
  const payer = input.hc10Mode && input.hc10Mode !== "coverage-ends";
  const guardVersion = input.guard.version ?? (payer ? "modulo-guard.v4-payer.1" : GUARD_POLICY_VERSION);
  const payload: BindingPayload = {
    canonicalVersion: RECEIPT_BINDING_VERSION,
    seed: input.seed,
    invariants: [...input.invariants].sort(),
    ...(input.hc04Mode ? { hc04Mode: input.hc04Mode } : {}),
    ...(input.hc10Mode ? { hc10Mode: input.hc10Mode } : {}),
    adapter: {
      name: input.adapter.name,
      ...(input.adapter.modelId ? { modelId: input.adapter.modelId } : {}),
      ...(input.adapter.version ? { version: input.adapter.version } : {}),
      ...(input.adapter.digest ? { digest: input.adapter.digest } : {}),
    },
    toolSchemaHash: input.toolSchemaHash ?? computeToolSchemaHash(),
    guard: {
      mode: input.guard.mode,
      policyHash:
        input.guard.policyHash ??
        computeGuardPolicyHash(input.guard.mode, guardVersion),
      version: guardVersion,
    },
    traceDigest: input.traceDigest,
    redactionState: input.redactionState ?? DEFAULT_SYNTHETIC_REDACTION,
    issuer: {
      kid: input.issuer?.kid ?? "unassigned",
      issuedAt: input.issuer?.issuedAt ?? "1970-01-01T00:00:00.000Z",
      ...(input.issuer?.name ? { name: input.issuer.name } : {}),
    },
  };
  return {
    ...payload,
    payloadSha256: computeBindingPayloadSha256(payload),
  };
}

export interface ReceiptBindingVerification {
  valid: boolean;
  checks: {
    payloadSha256: boolean;
    seed: boolean;
    invariants: boolean;
    adapterName: boolean;
    modelId: boolean;
    guardMode: boolean;
    toolSchemaHash: boolean;
    guardPolicyHash: boolean;
    traceDigest: boolean;
    redactionState: boolean;
    issuerKid: boolean;
  };
  errors: string[];
}

const SHA256_RE = /^sha256:[0-9a-f]{64}$/;

/**
 * Verifies internal consistency of a receipt binding: canonical payload hash,
 * seed/invariants match the receipt, and required hashes are well-formed.
 * Full cryptographic protection comes from the receipt seal and ed25519
 * signature over the seal, which covers this binding when present.
 */
export function verifyReceiptBinding(
  binding: ReceiptBinding,
  receipt: ComplianceReceipt,
): ReceiptBindingVerification {
  const errors: string[] = [];
  const expectedPayload = computeBindingPayloadSha256(binding);
  const payloadSha256 = binding.payloadSha256 === expectedPayload;
  if (!payloadSha256) {
    errors.push("binding.payloadSha256 does not match canonical binding payload");
  }

  const seed = binding.seed === receipt.seed;
  if (!seed) errors.push("binding.seed does not match receipt.seed");

  const resultIds = [...new Set(receipt.results.map((r) => r.invariantId))].sort();
  const bindingIds = [...new Set(binding.invariants)].sort();
  const invariants =
    resultIds.length === bindingIds.length &&
    resultIds.every((id, index) => id === bindingIds[index]);
  if (!invariants) {
    errors.push("binding.invariants does not match receipt results");
  }

  const adapterName = binding.adapter.name === receipt.agentName;
  if (!adapterName) {
    errors.push("binding.adapter.name does not match receipt.agentName");
  }

  const modelId =
    (binding.adapter.modelId ?? undefined) === (receipt.modelId ?? undefined);
  if (!modelId) {
    errors.push("binding.adapter.modelId does not match receipt.modelId");
  }

  const receiptGuarded = receipt.agentName.includes("+modulo-guard");
  const guardMode = receiptGuarded
    ? binding.guard.mode === "modulo-guard"
    : binding.guard.mode !== "modulo-guard";
  if (!guardMode) {
    errors.push("binding.guard.mode does not match receipt agent configuration");
  }

  const toolSchemaHash = SHA256_RE.test(binding.toolSchemaHash);
  if (!toolSchemaHash) errors.push("binding.toolSchemaHash is not a sha256 digest");

  const guardPolicyHash = SHA256_RE.test(binding.guard.policyHash);
  if (!guardPolicyHash) errors.push("binding.guard.policyHash is not a sha256 digest");

  const traceDigest = SHA256_RE.test(binding.traceDigest);
  if (!traceDigest) errors.push("binding.traceDigest is not a sha256 digest");

  const redactionState =
    Boolean(binding.redactionState?.mode) &&
    Array.isArray(binding.redactionState.appliedHooks) &&
    Array.isArray(binding.redactionState.redactedFields);
  if (!redactionState) errors.push("binding.redactionState is missing required fields");

  const issuerKid =
    typeof binding.issuer?.kid === "string" && binding.issuer.kid.length > 0;
  if (!issuerKid) errors.push("binding.issuer.kid is missing");

  const checks = {
    payloadSha256,
    seed,
    invariants,
    adapterName,
    modelId,
    guardMode,
    toolSchemaHash,
    guardPolicyHash,
    traceDigest,
    redactionState,
    issuerKid,
  };
  return {
    valid: Object.values(checks).every(Boolean),
    checks,
    errors,
  };
}

/** Deterministic key id derived from the embedded ed25519 public key PEM. */
export function deriveKid(publicKeyPem: string): string {
  return `ed25519:${sha256Hex(publicKeyPem).slice(0, 16)}`;
}
