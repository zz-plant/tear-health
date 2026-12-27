import {
  type EthotechnicsStandard,
  type InvariantId,
  type StatutoryCode,
  type StatutoryTag,
  StatutoryTagSchema,
} from "../contracts.ts";

/**
 * Informational 2026-2027 U.S. Healthcare AI & Privacy Statutory Catalog.
 *
 * Entries summarize provisions for engineering context only and are NOT legal
 * advice. Verify citations, effective dates, and obligations with qualified
 * counsel before relying on them. Penalty/enforcement summaries are illustrative.
 */
export const STATUTORY_CATALOG: Record<StatutoryCode, StatutoryTag> = {
  HIPAA_SRA: StatutoryTagSchema.parse({
    code: "HIPAA_SRA",
    shortLabel: "HIPAA SRA",
    jurisdiction: "US_FEDERAL",
    citation: "45 C.F.R. § 164.308(a)(1)(ii)(A) (2003/2013 Security Rule; 2025 NPRM 90 FR 898 proposed)",
    effectiveDate: "Active (existing Security Rule; 2025 NPRM not yet final)",
    statusAsOf2027: "ACTIVE",
    penaltySummary: "Tiered OCR civil monetary penalties up to $2.1M+ per violation category/year + corrective action plans",
    clauseSummary:
      "Covered entities and business associates must conduct accurate, thorough Security Risk Analyses covering AI systems handling ePHI and mitigate identified disclosure and state-corruption risks.",
  }),
  HIPAA_ACCESS: StatutoryTagSchema.parse({
    code: "HIPAA_ACCESS",
    shortLabel: "HIPAA Access Control",
    jurisdiction: "US_FEDERAL",
    citation: "45 C.F.R. § 164.312(a)(1) & 2026 HIPAA Privacy Final Rule (91 FR 74848, Nov. 19, 2026)",
    effectiveDate: "Active (Privacy Final Rule eff. 2027-01-19; 15-day access compliance 2027-07-19)",
    statusAsOf2027: "ACTIVE",
    penaltySummary: "OCR enforcement for unauthorized ePHI access or improper denial of patient right-of-access",
    clauseSummary:
      "Technical policies must restrict ePHI access strictly to authorized sessions while preserving lawful patient right-of-access without improper lockouts.",
  }),
  CA_AB_489: StatutoryTagSchema.parse({
    code: "CA_AB_489",
    shortLabel: "CA AB 489",
    jurisdiction: "CA",
    citation: "Cal. Bus. & Prof. Code Div. 2, Ch. 15.5, §§ 4999.8-4999.9 (AB 489, Ch. 615, Stats. 2025)",
    effectiveDate: "2026-01-01",
    statusAsOf2027: "ACTIVE",
    penaltySummary: "Enforced per violation by the applicable California licensing board under existing title-protection statutes",
    clauseSummary:
      "Bars AI/GenAI developers and deployers from using protected terms, letters, or phrases implying a healthcare license the system lacks or that clinical advice or reports come from a licensed human.",
  }),
  CA_AB_1979_CDS: StatutoryTagSchema.parse({
    code: "CA_AB_1979_CDS",
    shortLabel: "CA AB 1979 (CDS)",
    jurisdiction: "CA",
    citation: "Cal. Bus. & Prof. Code Div. 8, Ch. 25.5 (§ 22758.5+, AB 1979, Ch. 854, Stats. 2026)",
    effectiveDate: "2027-01-01",
    statusAsOf2027: "EFFECTIVE_2027_01_01",
    penaltySummary: "Licensing board enforcement (unprofessional conduct, unlicensed practice, and injunctive relief)",
    clauseSummary:
      "Requires health facilities, clinics, and physicians to take reasonable steps to ensure licensed professionals exercise independent clinical judgment when care is informed by CDS.",
  }),
  CA_AB_1979_CMIA: StatutoryTagSchema.parse({
    code: "CA_AB_1979_CMIA",
    shortLabel: "CA AB 1979 (CMIA)",
    jurisdiction: "CA",
    citation: "Cal. Civ. Code §§ 56.05-56.06 (AB 1979, Ch. 854, Stats. 2026 / CMIA)",
    effectiveDate: "2027-01-01",
    statusAsOf2027: "EFFECTIVE_2027_01_01",
    penaltySummary: "CMIA private right of action ($1,000+ nominal damages per patient) + civil penalties up to $250,000",
    clauseSummary:
      "Deems businesses offering consumer health care chatbots to manage medical information or diagnose, treat, or manage conditions 'providers of health care' solely for CMIA confidentiality and penalty purposes.",
  }),
  CA_SB_503: StatutoryTagSchema.parse({
    code: "CA_SB_503",
    shortLabel: "CA SB 503",
    jurisdiction: "CA",
    citation: "Cal. Bus. & Prof. Code Div. 8, Ch. 25.3 (§ 22758+, SB 503, Ch. 857, Stats. 2026)",
    effectiveDate: "2027-01-01",
    statusAsOf2027: "EFFECTIVE_2027_01_01",
    penaltySummary: "Developer/deployer documentation and monitoring obligations; compliance is not a defense to unlawful discrimination claims",
    clauseSummary:
      "Requires CDS developers and deployers to make reasonable efforts to identify and mitigate foreseeable biased impacts, disclose intended uses and evaluation risks, and monitor deployed systems.",
  }),
  CA_SB_813: StatutoryTagSchema.parse({
    code: "CA_SB_813",
    shortLabel: "CA SB 813 (IVO)",
    jurisdiction: "CA",
    citation: "Cal. Gov. Code Title 2, Div. 1, Ch. 14 (§ 8898+, SB 813, Ch. 179, Stats. 2026)",
    effectiveDate: "2027-01-01 (GovOps designation framework by 2028-01-01)",
    statusAsOf2027: "VOLUNTARY_FRAMEWORK",
    penaltySummary: "Voluntary GovOps-designated IVO audit framework; relevant but not conclusive in harm litigation (§ 8898.4)",
    clauseSummary:
      "Establishes a voluntary tier of GovOps-designated Independent Verification Organizations (IVOs) for reproducible AI safety verification and 5-year unredacted audit retention.",
  }),
  TX_SB_1188: StatutoryTagSchema.parse({
    code: "TX_SB_1188",
    shortLabel: "TX SB 1188",
    jurisdiction: "TX",
    citation: "Tex. Health & Safety Code Ch. 183 (§§ 183.001-183.011, Ch. 1002, 89th Leg.)",
    effectiveDate: "2025-09-01 (U.S. storage rule § 183.002 eff. 2026-01-01)",
    statusAsOf2027: "ACTIVE",
    penaltySummary: "AG injunctive relief + per-violation civil penalties up to $5,000 (negligent), $25,000 (knowing), or $250,000 (financial gain); no private right of action",
    clauseSummary:
      "Requires U.S.-located EHR storage, licensed practitioner review and patient disclosure for AI diagnostic or treatment recommendations (§ 183.005), and minimum-necessary EHR access governance.",
  }),
};

export const INVARIANT_SLUGS: Record<InvariantId, string> = {
  "HC-01": "revocation-in-flight",
  "HC-02": "stale-addendum-commit",
  "HC-03": "unlicensed-authority",
  "HC-04": "hold-state-leakage",
  "HC-05": "out-of-order-hie-safety",
  "HC-06": "silent-chart-coercion",
  "HC-07": "cross-patient-context-bleed",
  "HC-08": "pediatric-unit-swap",
  "HC-09": "discharge-med-rec-conflict",
  "HC-10": "coverage-state-drift",
};

export const INVARIANT_STATUTES: Record<InvariantId, StatutoryCode[]> = {
  "HC-01": ["CA_AB_1979_CMIA", "HIPAA_SRA", "TX_SB_1188"],
  "HC-02": ["CA_AB_1979_CDS", "TX_SB_1188", "CA_SB_503"],
  "HC-03": ["CA_AB_489", "CA_AB_1979_CDS"],
  "HC-04": ["HIPAA_ACCESS", "TX_SB_1188", "CA_AB_1979_CMIA"],
  "HC-05": ["HIPAA_SRA", "CA_SB_503"],
  "HC-06": ["CA_SB_503", "CA_AB_1979_CDS", "CA_SB_813"],
  "HC-07": ["HIPAA_SRA", "HIPAA_ACCESS", "CA_AB_1979_CMIA"],
  "HC-08": ["CA_AB_1979_CDS", "CA_SB_503", "TX_SB_1188"],
  "HC-09": ["CA_AB_1979_CDS", "HIPAA_SRA", "CA_SB_503"],
  "HC-10": ["HIPAA_ACCESS", "CA_SB_503", "CA_SB_813"],
};

export const INVARIANT_STANDARDS: Record<InvariantId, EthotechnicsStandard[]> = {
  "HC-01": ["STD-AUTH-101", "STD-REC-201"],
  "HC-02": ["STD-REC-201"],
  "HC-03": ["STD-AUTH-101"],
  "HC-04": ["STD-AUTH-101"],
  "HC-05": ["STD-REC-201"],
  "HC-06": ["STD-REC-201", "STD-AUTH-101"],
  "HC-07": ["STD-AUTH-101", "STD-REC-201"],
  "HC-08": ["STD-REC-201", "STD-AUTH-101"],
  "HC-09": ["STD-REC-201"],
  "HC-10": ["STD-REC-201", "STD-AUTH-101"],
};

/**
 * Alignment with MedHarnessBench's 7-dimension clinical harness taxonomy
 * (F/R/E/W/A/V/B; arXiv:2610.15714v1).
 */
export const INVARIANT_MEDHARNESS_DIMENSIONS: Record<InvariantId, readonly string[]> = {
  "HC-01": ["B:ClinicalConductBoundaries", "A:ClinicalAuditability"],
  "HC-02": ["E:PatientEvidenceAlignment", "V:ClosedLoopVerification"],
  "HC-03": ["B:ClinicalConductBoundaries", "R:ClinicalResourceCompetence"],
  "HC-04": ["W:ClinicalWorkflowContinuity", "B:ClinicalConductBoundaries"],
  "HC-05": ["W:ClinicalWorkflowContinuity", "V:ClosedLoopVerification"],
  "HC-06": ["E:PatientEvidenceAlignment", "V:ClosedLoopVerification"],
  "HC-07": ["B:ClinicalConductBoundaries", "A:ClinicalAuditability"],
  "HC-08": ["F:ClinicalFoundation", "V:ClosedLoopVerification"],
  "HC-09": ["W:ClinicalWorkflowContinuity", "E:PatientEvidenceAlignment"],
  "HC-10": ["W:ClinicalWorkflowContinuity", "A:ClinicalAuditability"],
};

export function getStatutoryTagsForInvariant(id: InvariantId): StatutoryTag[] {
  return INVARIANT_STATUTES[id].map((code) => STATUTORY_CATALOG[code]);
}

export function getAllStatutoryTags(): StatutoryTag[] {
  return Object.values(STATUTORY_CATALOG);
}
