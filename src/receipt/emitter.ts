import {
  type ComplianceReceipt,
  ComplianceReceiptSchema,
  type InvariantId,
  type InvariantResult,
  type StatutoryTag,
} from "../contracts.ts";
import { canonicalJson, sha256Hex } from "../synthetic-fhir/prng.ts";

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
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const tearEngineVersion = input.tearEngineVersion ?? "@anomaly/tear@0.4.0";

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
