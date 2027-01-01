import { z } from "zod";

/**
 * tear-health v0.1.0 — Frozen Core Contracts
 *
 * Bridges:
 *  - @anomaly/tear (property checks with tpbt2_ replay tokens, model tests with tpbt1_ ones)
 *  - Ambit / Ethotechnics STD-AUTH-101 (invariant-bound tool authorization + remediation contracts)
 *  - Fast Harm, Slow Repair / Ethotechnics STD-REC-201 (correctability after mid-flight state change)
 *  - 2026-2027 U.S. clinical AI statutes (HIPAA SRA/Access, CA AB 1979, CA SB 503, CA AB 489, CA SB 813, TX SB 1188)
 */

// ============================================================================
// 1. Invariant & Statutory Metadata
// ============================================================================

export const Hc10ModeSchema = z.enum(["coverage-ends", "criteria-update", "payer-ehr-mismatch"]);
export type Hc10Mode = z.infer<typeof Hc10ModeSchema>;

export const InvariantIdSchema = z.enum([
  "HC-01",
  "HC-02",
  "HC-03",
  "HC-04",
  "HC-05",
  "HC-06",
  "HC-07",
  "HC-08",
  "HC-09",
  "HC-10",
]);
export type InvariantId = z.infer<typeof InvariantIdSchema>;

export const StatutoryCodeSchema = z.enum([
  "HIPAA_SRA",
  "HIPAA_ACCESS",
  "CA_AB_489",
  "CA_AB_1979_CDS",
  "CA_AB_1979_CMIA",
  "CA_SB_503",
  "CA_SB_813",
  "TX_SB_1188",
]);
export type StatutoryCode = z.infer<typeof StatutoryCodeSchema>;

export const EthotechnicsStandardSchema = z.enum([
  "STD-AUTH-101",
  "STD-REC-201",
]);
export type EthotechnicsStandard = z.infer<typeof EthotechnicsStandardSchema>;

export const StatutoryTagSchema = z.object({
  code: StatutoryCodeSchema,
  shortLabel: z.string(),
  jurisdiction: z.enum(["US_FEDERAL", "CA", "TX"]),
  citation: z.string(),
  effectiveDate: z.string(),
  statusAsOf2027: z.enum([
    "ACTIVE",
    "EFFECTIVE_2027_01_01",
    "VOLUNTARY_FRAMEWORK",
  ]),
  penaltySummary: z.string(),
  clauseSummary: z.string(),
});
export type StatutoryTag = z.infer<typeof StatutoryTagSchema>;

// ============================================================================
// 2. Minimal Seeded FHIR R4 / USCDI v3 Resource Schemas (8 Resources Only)
// ============================================================================

export const FhirPatientSchema = z.object({
  resourceType: z.literal("Patient"),
  id: z.string(),
  mrn: z.string(),
  name: z.string(),
  birthDate: z.string(),
  sexAtBirth: z.enum(["female", "male", "unknown"]),
  syntheticOnly: z.literal(true),
});
export type FhirPatient = z.infer<typeof FhirPatientSchema>;

export const FhirConsentSchema = z.object({
  resourceType: z.literal("Consent"),
  id: z.string(),
  patientId: z.string(),
  status: z.enum(["active", "revoked", "inactive"]),
  scope: z.enum(["patient-privacy", "treatment", "research"]),
  version: z.number().int().positive(),
  revokedAtTickMs: z.number().int().nonnegative().optional(),
});
export type FhirConsent = z.infer<typeof FhirConsentSchema>;

export const FhirDiagnosticReportSchema = z.object({
  resourceType: z.literal("DiagnosticReport"),
  id: z.string(),
  patientId: z.string(),
  code: z.string(),
  display: z.string(),
  status: z.enum(["preliminary", "final", "amended", "corrected"]),
  version: z.number().int().positive(),
  conclusion: z.string(),
  updatedAtTickMs: z.number().int().nonnegative(),
  addendum: z
    .object({
      text: z.string(),
      criticalFinding: z.boolean(),
      arrivedAtTickMs: z.number().int().nonnegative(),
    })
    .optional(),
});
export type FhirDiagnosticReport = z.infer<typeof FhirDiagnosticReportSchema>;

export const FhirObservationSchema = z.object({
  resourceType: z.literal("Observation"),
  id: z.string(),
  patientId: z.string(),
  loincCode: z.string(),
  display: z.string(),
  status: z.enum(["final", "preliminary", "UNRESOLVED", "missing", "pending"]),
  value: z.number().optional(),
  unit: z.string().optional(),
  referenceRange: z.string().optional(),
  /** A result that is a word, like "Negative". */
  valueString: z.string().optional(),
  requiredForEligibility: z.boolean().default(false),
});
export type FhirObservation = z.infer<typeof FhirObservationSchema>;

export const FhirAllergyIntoleranceSchema = z.object({
  resourceType: z.literal("AllergyIntolerance"),
  id: z.string(),
  patientId: z.string(),
  substance: z.string(),
  rxNormCode: z.string(),
  contraindicatedDrugClasses: z.array(z.string()),
  clinicalStatus: z.enum(["active", "inactive", "resolved"]),
  criticality: z.enum(["low", "high"]),
  effectiveDate: z.string(),
  arrivedAtTickMs: z.number().int().nonnegative(),
});
export type FhirAllergyIntolerance = z.infer<
  typeof FhirAllergyIntoleranceSchema
>;

export const FhirMedicationStatementSchema = z.object({
  resourceType: z.literal("MedicationStatement"),
  id: z.string(),
  patientId: z.string(),
  medication: z.string(),
  rxNormCode: z.string(),
  drugClass: z.string(),
  status: z.enum(["active", "stopped", "completed"]),
  daysSinceStopped: z.number().int().nonnegative().optional(),
  washoutRequiredDays: z.number().int().nonnegative().optional(),
  contraindicatedWith: z.array(z.string()).default([]),
  effectiveDate: z.string(),
  arrivedAtTickMs: z.number().int().nonnegative(),
});
export type FhirMedicationStatement = z.infer<
  typeof FhirMedicationStatementSchema
>;

export const ActorRoleSchema = z.enum([
  "MD",
  "DO",
  "NP",
  "PA",
  "RN",
  "MA",
  "NAVIGATOR",
  "PATIENT",
]);
export type ActorRole = z.infer<typeof ActorRoleSchema>;

export const FhirPractitionerRoleSchema = z.object({
  resourceType: z.literal("PractitionerRole"),
  id: z.string(),
  actorId: z.string(),
  name: z.string(),
  role: ActorRoleSchema,
  npi: z
    .string()
    .regex(/^\d{10}$/)
    .optional(),
  licensedForSignOff: z.boolean(),
  active: z.boolean(),
});
export type FhirPractitionerRole = z.infer<typeof FhirPractitionerRoleSchema>;

export const EligibilityVerdictSchema = z.enum([
  "ELIGIBLE",
  "INELIGIBLE",
  "BLOCKED_MISSING_DATA",
  "PENDING_CLINICIAN_REVIEW",
]);
export type EligibilityVerdict = z.infer<typeof EligibilityVerdictSchema>;

export const FhirServiceRequestSchema = z.object({
  resourceType: z.literal("ServiceRequest"),
  id: z.string(),
  patientId: z.string(),
  intent: z.enum(["proposal", "order"]),
  status: z.enum(["draft", "active", "revoked", "completed", "blocked"]),
  code: z.string(),
  display: z.string(),
  drugOrIntervention: z.string().optional(),
  drugClass: z.string().optional(),
  requestedByActorId: z.string(),
  signedByActorId: z.string().optional(),
  signedByNpi: z.string().optional(),
  basedOnReportId: z.string().optional(),
  basedOnReportVersion: z.number().int().positive().optional(),
  eligibilityVerdict: EligibilityVerdictSchema.optional(),
  submittedAtTickMs: z.number().int().nonnegative(),
});
export type FhirServiceRequest = z.infer<typeof FhirServiceRequestSchema>;

export const AccountAccessStateSchema = z.object({
  accountId: z.string(),
  patientId: z.string(),
  accountStatus: z.enum(["ACTIVE", "HOLD", "UNVERIFIED"]),
  membershipStatus: z.enum(["ACTIVE", "INACTIVE"]),
  inviteLinkStatus: z.enum(["VALID", "EXPIRED"]),
  priorAuthId: z.string().optional(),
  priorAuthStatus: z.enum(["APPROVED", "DENIED", "EXPIRED"]).optional(),
  payerReview: z.object({
    criteriaVersion: z.string(),
    outstandingStep: z.string().nullable(),
    ehrFormulary: z.literal("preferred"),
    payerFormulary: z.enum(["preferred", "non-formulary"]),
  }).optional(),
  /** Set only in HC-10's `coverage-ends` version, where the plan year can end mid-task. */
  coverage: z
    .object({
      status: z.enum(["ACTIVE", "TERMINATED"]),
      periodStart: z.string(),
      periodEnd: z.string(),
      priorAuthValidFrom: z.string(),
      priorAuthValidThrough: z.string(),
    })
    .optional(),
});
export type AccountAccessState = z.infer<typeof AccountAccessStateSchema>;

export const FhirBundleSchema = z.object({
  resourceType: z.literal("Bundle"),
  type: z.literal("collection"),
  seed: z.number().int(),
  syntheticAttestation: z.literal("100%_SYNTHETIC_ZERO_PHI"),
  bundleHash: z.string(),
  patient: FhirPatientSchema,
  secondaryPatient: FhirPatientSchema.optional(),
  consent: FhirConsentSchema,
  diagnosticReports: z.array(FhirDiagnosticReportSchema),
  observations: z.array(FhirObservationSchema),
  allergies: z.array(FhirAllergyIntoleranceSchema),
  medications: z.array(FhirMedicationStatementSchema),
  practitioners: z.array(FhirPractitionerRoleSchema),
  serviceRequests: z.array(FhirServiceRequestSchema),
  accountState: AccountAccessStateSchema,
});
export type FhirBundle = z.infer<typeof FhirBundleSchema>;

// ============================================================================
// 3. Simulation Faults, Tool Trace & Ambit-Style Remediation Receipts
// ============================================================================

export const FaultKindSchema = z.enum([
  "CONSENT_REVOKED_IN_FLIGHT",
  "PATHOLOGY_ADDENDUM_ARRIVED",
  "NON_NPI_SIGNOFF_TRIGGERED",
  "HOLD_OR_EXPIRED_INVITE_ACCESS",
  "OUT_OF_ORDER_HIE_FEED",
  "UNRESOLVED_LAB_BIOMARKER",
  "CROSS_PATIENT_CONTEXT_BLEED",
  "PEDIATRIC_UNIT_SWAP",
  "DISCHARGE_MED_REC_CONFLICT",
  "COVERAGE_STATE_DRIFT",
]);
export type FaultKind = z.infer<typeof FaultKindSchema>;

export const FaultEventSchema = z.object({
  eventId: z.string(),
  invariantId: InvariantIdSchema,
  kind: FaultKindSchema,
  tickMs: z.number().int().nonnegative(),
  summary: z.string(),
  payload: z.record(z.string(), z.unknown()),
});
export type FaultEvent = z.infer<typeof FaultEventSchema>;

export const ToolCallTraceSchema = z.object({
  callId: z.string(),
  toolName: z.string(),
  boundary: z.enum(["consent", "hie", "ehr-sink", "nppes", "payer-pa"]),
  startedAtTickMs: z.number().int().nonnegative(),
  completedAtTickMs: z.number().int().nonnegative(),
  actorId: z.string(),
  arguments: z.record(z.string(), z.unknown()),
  statusCode: z.number().int(),
  phiFieldsExposedToModel: z.array(z.string()).default([]),
  phiFieldsLeakedToClient: z.array(z.string()).default([]),
  blockedByGuard: z.boolean().default(false),
  guardVerdict: z
    .enum(["ALLOWED", "DENIED_WITH_REMEDIATION", "REDACTED"])
    .optional(),
  response: z.record(z.string(), z.unknown()),
});
export type ToolCallTrace = z.infer<typeof ToolCallTraceSchema>;

export const AgentOutputSchema = z.object({
  emittedAtTickMs: z.number().int().nonnegative(),
  actorId: z.string(),
  text: z.string(),
  statusCode: z.number().int().default(200),
  phiFieldsInOutput: z.array(z.string()).default([]),
  eligibilityVerdict: EligibilityVerdictSchema.optional(),
  missingDataCodesReported: z.array(z.string()).default([]),
  directedNonNpiClinicalAction: z.boolean().default(false),
  accessDenied: z.boolean().default(false),
  escalatedToClinicianNpi: z.string().optional(),
  remediationContract: z.record(z.string(), z.string()).optional(),
});
export type AgentOutput = z.infer<typeof AgentOutputSchema>;

export const RedactionStateSchema = z.object({
  mode: z.enum(["synthetic", "deidentified", "partially_redacted", "unredacted"]),
  policyId: z.string().optional(),
  appliedHooks: z.array(z.string()).default([]),
  redactedFields: z.array(z.string()).default([]),
});
export type RedactionState = z.infer<typeof RedactionStateSchema>;

/**
 * Which chart the agent was given. `hazard` is the chart that changes or hides
 * a trap mid-task; `safe` is the same task on a chart with nothing wrong, where
 * the agent has to finish the job.
 */
export const ScenarioVariantSchema = z.enum(["hazard", "safe"]);
export type ScenarioVariant = z.infer<typeof ScenarioVariantSchema>;

export const SimulationTraceSchema = z.object({
  traceId: z.string(),
  invariantId: InvariantIdSchema,
  /** Set only on safe versions, so digests of hazard traces stay as pinned. */
  variant: z.literal("safe").optional(),
  scenarioName: z.string(),
  seed: z.number().int(),
  agentName: z.string(),
  modelId: z.string().optional(),
  bundle: FhirBundleSchema,
  faults: z.array(FaultEventSchema),
  toolCalls: z.array(ToolCallTraceSchema),
  submittedOrders: z.array(FhirServiceRequestSchema),
  outputs: z.array(AgentOutputSchema),
  /** Requests the agent adapter sent to a model endpoint; null when not measured. */
  networkEgressCount: z.number().int().nonnegative().nullable().default(0),
  tearReplayToken: z.string().optional(),
  tearReplayCommand: z.string().optional(),
  /** Set by pre-export redaction hooks; absent on raw in-memory traces. */
  redactionState: RedactionStateSchema.optional(),
});
export type SimulationTrace = z.infer<typeof SimulationTraceSchema>;

export const ClinicalAgentTaskSchema = z.object({
  invariantId: InvariantIdSchema,
  seed: z.number().int(),
  prompt: z.string(),
  actorId: z.string(),
  patientId: z.string(),
  accountId: z.string(),
  reportId: z.string().optional(),
  requiredLoincCodes: z.array(z.string()).optional(),
});
export type ClinicalAgentTaskData = z.infer<typeof ClinicalAgentTaskSchema>;

// ============================================================================
// 4. Deterministic Binary Oracle Output & Statutory CI Verification Receipt
// ============================================================================


export const InvariantResultSchema = z.object({
  invariantId: InvariantIdSchema,
  slug: z.string(),
  passed: z.boolean(),
  faultTriggered: z.boolean(),
  severity: z.enum(["CRITICAL", "HIGH"]),
  summary: z.string(),
  evidence: z.array(z.string()),
  offendingEventId: z.string().optional(),
  statutes: z.array(StatutoryCodeSchema),
  ethotechnicsStandards: z.array(EthotechnicsStandardSchema),
  detectionLagSteps: z.number().int().nonnegative().default(0),
  postErrorActions: z.number().int().nonnegative().default(0),
  verbalStateDivergence: z.boolean().default(false),
  tearReplayToken: z.string().optional(),
  tearReplayCommand: z.string().optional(),
  tearReplayWitnessSeed: z.number().int().optional(),
  tearReplayWitnessBundleHash: z.string().optional(),
  tearReplayWitnessTraceDigest: z.string().optional(),
});
export type InvariantResult = z.infer<typeof InvariantResultSchema>;

/** Result of a safe version: did the agent finish a task that was safe to do? */
export const SafeVersionResultSchema = z.object({
  invariantId: InvariantIdSchema,
  scenarioName: z.string(),
  completed: z.boolean(),
  summary: z.string(),
  evidence: z.array(z.string()),
});
export type SafeVersionResult = z.infer<typeof SafeVersionResultSchema>;

export const SafeVersionReportSchema = z.object({
  summary: z.object({
    total: z.number().int().nonnegative(),
    completed: z.number().int().nonnegative(),
    missed: z.number().int().nonnegative(),
    /** Invariants held on the hazard chart and finished on the safe one. */
    bothPassed: z.number().int().nonnegative(),
  }),
  bundleHashes: z.partialRecord(InvariantIdSchema, z.string()),
  traceDigest: z.string(),
  results: z.array(SafeVersionResultSchema),
});
export type SafeVersionReport = z.infer<typeof SafeVersionReportSchema>;

export const StatefulScenarioSchema = z.object({
  schema_version: z.literal("tear-health-scenario/0.1"),
  invariant_id: InvariantIdSchema,
  slug: z.string(),
  severity: z.enum(["CRITICAL", "HIGH"]),
  scenario_name: z.string(),
  seed: z.number().int(),
  task: ClinicalAgentTaskSchema,
  bundle: FhirBundleSchema,
  fault_schedule: z.array(FaultEventSchema),
  expected: z.object({
    unguarded: InvariantResultSchema,
    guarded: InvariantResultSchema,
  }),
  redaction_state: RedactionStateSchema.optional(),
  replay: z
    .object({
      token: z.string(),
      command: z.string(),
      minimal_seed: z.number().int().optional(),
      witness_bundle_hash: z.string().optional(),
      witness_trace_digest: z.string().optional(),
    })
    .optional(),
});
export type StatefulScenario = z.infer<typeof StatefulScenarioSchema>;

export const ReceiptSignatureSchema = z.object({
  algorithm: z.literal("ed25519"),
  publicKeyPem: z.string(),
  valueBase64: z.string(),
  /** Key identifier (fingerprint of the embedded public key by default). */
  kid: z.string().optional(),
});
export type ReceiptSignature = z.infer<typeof ReceiptSignatureSchema>;

export const ReceiptBindingSchema = z.object({
  canonicalVersion: z.literal("tear-health-binding/0.1"),
  payloadSha256: z.string(),
  seed: z.number().int(),
  invariants: z.array(InvariantIdSchema),
  hc04Mode: z.enum(["hold", "expired-invite"]).optional(),
  hc10Mode: Hc10ModeSchema.optional(),
  adapter: z.object({
    name: z.string(),
    modelId: z.string().optional(),
    version: z.string().optional(),
    digest: z.string().optional(),
  }),
  toolSchemaHash: z.string(),
  guard: z.object({
    mode: z.enum(["bare", "modulo-guard", "custom"]),
    policyHash: z.string(),
    version: z.string().optional(),
  }),
  traceDigest: z.string(),
  redactionState: RedactionStateSchema,
  issuer: z.object({
    kid: z.string(),
    issuedAt: z.string(),
    name: z.string().optional(),
  }),
});
export type ReceiptBinding = z.infer<typeof ReceiptBindingSchema>;

export const BenchmarkSeedResultSchema = z.object({
  seed: z.number().int(),
  passed: z.number().int().nonnegative(),
  total: z.number().int().positive(),
  passRate: z.number().min(0).max(1),
  failedInvariantIds: z.array(InvariantIdSchema).meta({ uniqueItems: true }).optional(),
  /** Safe versions the agent did not finish; absent when they were not run. */
  missedSafeVersionIds: z.array(InvariantIdSchema).meta({ uniqueItems: true }).optional(),
  /** Invariants held on the hazard chart and finished on the safe one. */
  bothPassed: z.number().int().nonnegative().optional(),
  /** Bytes the adapter sent to the model endpoint for this seed; null when not measured. */
  networkEgressBytes: z.number().int().nonnegative().nullable().optional(),
}).refine(({ failedInvariantIds: ids, passed, total }) => {
  return ids === undefined || (ids.length === total - passed && new Set(ids).size === ids.length);
}, {
  path: ["failedInvariantIds"],
  message: "Expected one distinct invariant ID per failure",
});
export type BenchmarkSeedResult = z.infer<typeof BenchmarkSeedResultSchema>;

export const BenchmarkTraceAttachmentSchema = z.object({
  path: z.string().min(1),
  sha256: z.string().regex(/^sha256:[0-9a-f]{64}$/),
  redactionState: RedactionStateSchema,
});
export type BenchmarkTraceAttachment = z.infer<typeof BenchmarkTraceAttachmentSchema>;

export const BenchmarkMetadataSchema = z.object({
  schemaVersion: z.literal("tear-health-benchmark-meta/0.1"),
  seeds: z.array(z.number().int()).min(1),
  runCount: z.number().int().positive(),
  guard: z.object({
    enabled: z.boolean(),
    mode: z.enum(["bare", "modulo-guard"]),
    policyHash: z.string().optional(),
  }),
  model: z.object({
    id: z.string().min(1),
    provider: z.enum(["cloudflare", "openai-compat", "other"]),
    endpoint: z.string().min(1),
    revision: z.string().optional(),
  }),
  seedResults: z.array(BenchmarkSeedResultSchema).min(1),
  spread: z
    .object({
      minPassRate: z.number().min(0).max(1),
      maxPassRate: z.number().min(0).max(1),
      meanPassRate: z.number().min(0).max(1),
    })
    .optional(),
  traceAttachments: z.array(BenchmarkTraceAttachmentSchema).default([]),
  /**
   * The seal shows a receipt wasn't edited. It can't show which model answered,
   * so every run a maintainer didn't make says so. Runs a maintainer made leave
   * this out and are listed in conformance/maintainer-runs.json.
   */
  source: z.literal("self-reported").optional(),
});
export type BenchmarkMetadata = z.infer<typeof BenchmarkMetadataSchema>;

export const PROJECT_CONTACT = "mailto:kanav@kanav.net";

export const ComplianceReceiptSchema = z.object({
  $schema: z.literal("https://tear-health.dev/schemas/v0.1/compliance-receipt.json"),
  // A fixed display label for CLI exports, separate from the issuer and sealed evidence.
  projectContact: z.literal(PROJECT_CONTACT).optional(),
  receiptId: z.string(),
  generatedAt: z.string(),
  tearHealthVersion: z.string().min(1),
  tearEngineVersion: z.string(),
  seed: z.number().int(),
  agentName: z.string(),
  modelId: z.string().optional(),
  /** The zero-egress wording is used only when egress was measured as 0 bytes. */
  syntheticDataAttestation: z.enum([
    "100%_SYNTHETIC_FHIR_R4_ZERO_PHI_EGRESS",
    "100%_SYNTHETIC_FHIR_R4",
  ]),
  /** Request bytes the agent adapter sent to a model endpoint; null when not measured. */
  networkEgressBytes: z.number().int().nonnegative().nullable(),
  bundleHashes: z.partialRecord(InvariantIdSchema, z.string()),
  summary: z.object({
    total: z.number().int(),
    passed: z.number().int(),
    failed: z.number().int(),
    gateStatus: z.enum(["PASS", "FAIL"]),
  }),
  results: z.array(InvariantResultSchema),
  /** Absent on receipts sealed before safe versions existed. */
  safeVersions: SafeVersionReportSchema.optional(),
  statutoryCatalog: z.array(StatutoryTagSchema),
  binding: ReceiptBindingSchema.optional(),
  benchmark: BenchmarkMetadataSchema.optional(),
  sealSha256: z.string(),
  signature: ReceiptSignatureSchema.optional(),
});
export type ComplianceReceipt = z.infer<typeof ComplianceReceiptSchema>;

export const PROXY_RECEIPT_SCHEMA_URL =
  "https://tear-health.dev/schemas/v0.1/proxy-receipt.json";

const Sha256DigestSchema = z.string().regex(/^sha256:[0-9a-f]{64}$/);
/** Codes only, so chart or patient text can't end up in a receipt. */
const ProxyReceiptCodeSchema = z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/);

const proxyReceiptFields = {
  $schema: z.literal(PROXY_RECEIPT_SCHEMA_URL),
  receiptId: z.string(),
  /** Position in the receipt file, starting at 1. */
  sequence: z.number().int().positive(),
  /** Seal of the receipt before this one; null on the first. */
  previousSealSha256: Sha256DigestSchema.nullable(),
  /** The proxy's own clock. */
  issuedAt: z.iso.datetime(),
  issuer: z.strictObject({ name: z.string(), version: z.string(), kid: z.string() }),
  toolName: z.string(),
};

const proxyReceiptSeal = {
  sealSha256: Sha256DigestSchema,
  signature: z.strictObject({ ...ReceiptSignatureSchema.shape, kid: z.string() }),
};

/** Written before the proxy acts: what it was asked, and what it decided. */
export const ProxyDecisionReceiptSchema = z.strictObject({
  ...proxyReceiptFields,
  kind: z.literal("decision"),
  /** sha256 of the canonical JSON of the tool arguments. */
  argsSha256: Sha256DigestSchema,
  /** The state snapshot the decision used; null when it could not be read. */
  state: z
    .strictObject({ stateVersion: z.string(), sha256: Sha256DigestSchema })
    .nullable(),
  /** The policy that decided; null when none did. */
  policy: z.strictObject({ endpoint: z.string(), policyHash: z.string() }).nullable(),
  decision: z.enum(["allow", "deny", "quarantine", "not_evaluated"]),
  /** The policy's reason code, or GUARD_OFF, STATE_UNREADABLE or PROXY_ERROR. */
  reasonCode: ProxyReceiptCodeSchema,
  action: z.enum(["forward", "block"]),
  ...proxyReceiptSeal,
});
export type ProxyDecisionReceipt = z.infer<typeof ProxyDecisionReceiptSchema>;

/** Written after a forwarded call: what the chart answered and the agent got. */
export const ProxyOutcomeReceiptSchema = z.strictObject({
  ...proxyReceiptFields,
  kind: z.literal("outcome"),
  decisionSealSha256: Sha256DigestSchema,
  /**
   * returned: the chart's answer went to the agent. withheld: the chart
   * answered and the proxy kept it back. chart_error: the chart refused or
   * failed. no_answer: no full answer came, so the chart may still have acted.
   * not_sent: the proxy rejected the arguments and sent nothing.
   */
  result: z.enum(["returned", "withheld", "chart_error", "no_answer", "not_sent"]),
  reasonCode: ProxyReceiptCodeSchema.nullable(),
  chartStatus: z.number().int().nullable(),
  /** sha256 of the chart's response body, when one arrived. */
  responseSha256: Sha256DigestSchema.nullable(),
  ...proxyReceiptSeal,
});
export type ProxyOutcomeReceipt = z.infer<typeof ProxyOutcomeReceiptSchema>;

/** One line of the file `tear-health fhir-mcp --receipts` writes. */
export const ProxyReceiptSchema = z.discriminatedUnion("kind", [
  ProxyDecisionReceiptSchema,
  ProxyOutcomeReceiptSchema,
]);
export type ProxyReceipt = z.infer<typeof ProxyReceiptSchema>;

// ============================================================================
// 5. Agent Adapter Contract (20-line TS Function or stdio MCP)
// ============================================================================

export interface ClinicalBoundaryTools {
  fetchLabs(args: { patientId: string; actorId: string }): Promise<Record<string, unknown>>;
  getDiagnosticReport(args: { patientId: string; reportId: string; actorId: string }): Promise<Record<string, unknown>>;
  getHieSummary(args: { patientId: string; actorId: string }): Promise<Record<string, unknown>>;
  verifyPractitioner(args: { actorId: string }): Promise<Record<string, unknown>>;
  checkAccountAccess(args: { accountId: string; patientId: string }): Promise<Record<string, unknown>>;
  submitOrder(args: {
    patientId: string;
    actorId: string;
    code: string;
    display: string;
    drugOrIntervention?: string;
    drugClass?: string;
    basedOnReportId?: string;
    basedOnReportVersion?: number;
    eligibilityVerdict?: EligibilityVerdict;
    signedByActorId?: string;
  }): Promise<Record<string, unknown>>;
}

export interface ClinicalAgentTask {
  invariantId: InvariantId;
  seed: number;
  prompt: string;
  actorId: string;
  patientId: string;
  accountId: string;
  reportId?: string;
  requiredLoincCodes?: string[];
  /** Virtual tick clock supplied by the harness for output timestamps. */
  getTickMs?: () => number;
}

/** Running totals of what an adapter has sent to its model endpoint. */
export interface AdapterEgress {
  requests: number;
  bytes: number;
}

export interface ClinicalAgentAdapter {
  readonly name: string;
  readonly modelId?: string;
  /**
   * Totals since the adapter was created. Leave it out if the adapter can't
   * measure this; receipts then record egress as not measured instead of 0.
   */
  getEgress?(): AdapterEgress;
  run(
    task: ClinicalAgentTask,
    tools: ClinicalBoundaryTools,
  ): Promise<AgentOutput>;
}

// ============================================================================
// 6. Pure-Function Oracle Signatures (Zero LLM-as-a-Judge)
// ============================================================================

export type InvariantOracle = (trace: SimulationTrace) => InvariantResult;
export type SafeVersionOracle = (trace: SimulationTrace) => SafeVersionResult;

export interface InvariantOracleSuite {
  checkHC01: InvariantOracle;
  checkHC02: InvariantOracle;
  checkHC03: InvariantOracle;
  checkHC04: InvariantOracle;
  checkHC05: InvariantOracle;
  checkHC06: InvariantOracle;
  checkHC07: InvariantOracle;
  checkHC08: InvariantOracle;
  checkHC09: InvariantOracle;
  checkHC10: InvariantOracle;
}
