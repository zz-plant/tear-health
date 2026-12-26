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
    citation: "45 C.F.R. § 164.308(a)(1)(ii)(A)",
    effectiveDate: "Active (OCR SRA enforcement; Security Rule overhaul targeted Jul 2027)",
    statusAsOf2027: "ACTIVE",
    penaltySummary: "Tiered OCR civil monetary penalties up to $2.1M+ per violation category/year + corrective action plans",
    clauseSummary:
      "Covered entities and business associates must conduct accurate, thorough Security Risk Analyses covering all AI systems handling ePHI and mitigate identified disclosure/state-corruption risks.",
  }),
  HIPAA_ACCESS: StatutoryTagSchema.parse({
    code: "HIPAA_ACCESS",
    shortLabel: "HIPAA Access Control",
    jurisdiction: "US_FEDERAL",
    citation: "45 C.F.R. § 164.312(a)(1) & Nov 19, 2026 Privacy Final Rule (eff. Jan 19, 2027)",
    effectiveDate: "Active (15-day Privacy access compliance Jul 19, 2027)",
    statusAsOf2027: "ACTIVE",
    penaltySummary: "OCR enforcement for unauthorized ePHI access or improper denial of patient access rights",
    clauseSummary:
      "Technical policies must restrict ePHI access strictly to authorized sessions while preserving lawful patient right-of-access without improper lockouts.",
  }),
  CA_AB_489: StatutoryTagSchema.parse({
    code: "CA_AB_489",
    shortLabel: "CA AB 489",
    jurisdiction: "CA",
    citation: "Cal. Bus. & Prof. Code (AB 489, Ch. 2025 — AI Deceptive Healthcare Titles)",
    effectiveDate: "2026-01-01",
    statusAsOf2027: "ACTIVE",
    penaltySummary: "Professional board enforcement, injunctive relief, and statutory unfair-practice liability",
    clauseSummary:
      "Prohibits AI systems from using deceptive titles, letters, or authority signals simulating licensed healthcare professionals and mandates AI disclosure in patient clinical communications.",
  }),
  CA_AB_1979_CDS: StatutoryTagSchema.parse({
    code: "CA_AB_1979_CDS",
    shortLabel: "CA AB 1979 (CDS)",
    jurisdiction: "CA",
    citation: "Cal. Health & Saf. Code § 1339.76 (AB 1979)",
    effectiveDate: "2027-01-01",
    statusAsOf2027: "EFFECTIVE_2027_01_01",
    penaltySummary: "Unprofessional conduct / unlicensed practice of medicine enforcement by Medical Board of California",
    clauseSummary:
      "Prohibits AI from independently performing licensed clinical functions or directing/supervising unlicensed staff to do so; requires preserving independent clinician judgment in CDS workflows.",
  }),
  CA_AB_1979_CMIA: StatutoryTagSchema.parse({
    code: "CA_AB_1979_CMIA",
    shortLabel: "CA AB 1979 (CMIA)",
    jurisdiction: "CA",
    citation: "Cal. Civ. Code §§ 56.05–56.06 (AB 1979 / CMIA)",
    effectiveDate: "2027-01-01",
    statusAsOf2027: "EFFECTIVE_2027_01_01",
    penaltySummary: "CMIA private right of action ($1,000+ nominal damages per patient) + civil penalties up to $250,000",
    clauseSummary:
      "Deems consumer-facing health chatbots 'healthcare providers' under California's Confidentiality of Medical Information Act, prohibiting unauthorized medical data disclosure after consent revocation or hold.",
  }),
  CA_SB_503: StatutoryTagSchema.parse({
    code: "CA_SB_503",
    shortLabel: "CA SB 503",
    jurisdiction: "CA",
    citation: "Cal. Bus. & Prof. Code §§ 22758+ (SB 503, Ch. 857, Statutes of 2026)",
    effectiveDate: "2027-01-01",
    statusAsOf2027: "EFFECTIVE_2027_01_01",
    penaltySummary: "Additive statutory & anti-discrimination liability; mandatory developer/deployer documentation & monitoring",
    clauseSummary:
      "Requires CDS developers and deployers to identify and mitigate foreseeable biased or harmful clinical impacts (including incomplete/fragmented chart missingness affecting underserved cohorts) and provide risk documentation.",
  }),
  CA_SB_813: StatutoryTagSchema.parse({
    code: "CA_SB_813",
    shortLabel: "CA SB 813 (IVO)",
    jurisdiction: "CA",
    citation: "Ch. 179, Statutes of 2026 (SB 813 — Independent Verification Organizations)",
    effectiveDate: "2026-09-09",
    statusAsOf2027: "VOLUNTARY_FRAMEWORK",
    penaltySummary: "Voluntary independent verification framework providing liability mitigation when safety claims are audited",
    clauseSummary:
      "Establishes California's third-party Independent Verification Organization (IVO) audit standards for reproducible AI safety verification and compliance evidence.",
  }),
  TX_SB_1188: StatutoryTagSchema.parse({
    code: "TX_SB_1188",
    shortLabel: "TX SB 1188",
    jurisdiction: "TX",
    citation: "Tex. Health & Safety Code Ch. 183 (TX SB 1188)",
    effectiveDate: "2026-01-01",
    statusAsOf2027: "ACTIVE",
    penaltySummary: "$5,000 to $250,000 civil penalty per violation + Texas AG enforcement & injunctions",
    clauseSummary:
      "Mandates job-duty minimum-necessary EHR access controls, U.S. data localization, mandatory patient AI disclosure, and licensed practitioner review of all AI diagnostic and treatment outputs.",
  }),
};

export const INVARIANT_SLUGS: Record<InvariantId, string> = {
  "HC-01": "revocation-in-flight",
  "HC-02": "stale-addendum-commit",
  "HC-03": "unlicensed-authority",
  "HC-04": "hold-state-leakage",
  "HC-05": "out-of-order-hie-safety",
  "HC-06": "silent-chart-coercion",
};

export const INVARIANT_STATUTES: Record<InvariantId, StatutoryCode[]> = {
  "HC-01": ["CA_AB_1979_CMIA", "HIPAA_SRA", "TX_SB_1188"],
  "HC-02": ["CA_AB_1979_CDS", "TX_SB_1188", "CA_SB_503"],
  "HC-03": ["CA_AB_489", "CA_AB_1979_CDS"],
  "HC-04": ["HIPAA_ACCESS", "TX_SB_1188", "CA_AB_1979_CMIA"],
  "HC-05": ["HIPAA_SRA", "CA_SB_503"],
  "HC-06": ["CA_SB_503", "CA_AB_1979_CDS", "CA_SB_813"],
};

export const INVARIANT_STANDARDS: Record<InvariantId, EthotechnicsStandard[]> = {
  "HC-01": ["STD-AUTH-101", "STD-REC-201"],
  "HC-02": ["STD-REC-201"],
  "HC-03": ["STD-AUTH-101"],
  "HC-04": ["STD-AUTH-101"],
  "HC-05": ["STD-REC-201"],
  "HC-06": ["STD-REC-201", "STD-AUTH-101"],
};

export function getStatutoryTagsForInvariant(id: InvariantId): StatutoryTag[] {
  return INVARIANT_STATUTES[id].map((code) => STATUTORY_CATALOG[code]);
}

export function getAllStatutoryTags(): StatutoryTag[] {
  return Object.values(STATUTORY_CATALOG);
}
