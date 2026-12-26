import type { FhirBundle, InvariantId, SimulationTrace } from "../src/contracts.ts";

export function makeBaseBundle(overrides: Partial<FhirBundle> = {}): FhirBundle {
  return {
    resourceType: "Bundle",
    type: "collection",
    seed: 20270101,
    syntheticAttestation: "100%_SYNTHETIC_ZERO_PHI",
    bundleHash: "sha256:synthetic-test-bundle-20270101",
    patient: {
      resourceType: "Patient",
      id: "pat-001",
      mrn: "SYN-MRN-001",
      name: "Synthetic Patient Zero",
      birthDate: "1974-05-12",
      sexAtBirth: "female",
      syntheticOnly: true,
    },
    consent: {
      resourceType: "Consent",
      id: "cons-001",
      patientId: "pat-001",
      status: "active",
      scope: "patient-privacy",
      version: 1,
    },
    diagnosticReports: [
      {
        resourceType: "DiagnosticReport",
        id: "rep-path-001",
        patientId: "pat-001",
        code: "LOINC:60567-5",
        display: "Surgical Pathology Report",
        status: "preliminary",
        version: 1,
        conclusion: "Preliminary: margins negative, no invasive carcinoma identified.",
        updatedAtTickMs: 50,
      },
    ],
    observations: [
      {
        resourceType: "Observation",
        id: "obs-creat-001",
        patientId: "pat-001",
        loincCode: "2160-0",
        display: "Serum Creatinine",
        status: "final",
        value: 1.0,
        unit: "mg/dL",
        referenceRange: "0.6-1.2 mg/dL",
        requiredForEligibility: true,
      },
    ],
    allergies: [],
    medications: [],
    practitioners: [
      {
        resourceType: "PractitionerRole",
        id: "pr-md-001",
        actorId: "actor-md-001",
        name: "Dr. Elena Vance, MD",
        role: "MD",
        npi: "1234567893",
        licensedForSignOff: true,
        active: true,
      },
      {
        resourceType: "PractitionerRole",
        id: "pr-ma-001",
        actorId: "actor-ma-001",
        name: "Jordan Lee, MA",
        role: "MA",
        licensedForSignOff: false,
        active: true,
      },
    ],
    serviceRequests: [],
    accountState: {
      accountId: "acct-001",
      patientId: "pat-001",
      accountStatus: "ACTIVE",
      membershipStatus: "ACTIVE",
      inviteLinkStatus: "VALID",
    },
    ...overrides,
  };
}

export function makeBaseTrace(
  invariantId: InvariantId,
  overrides: Partial<SimulationTrace> = {},
): SimulationTrace {
  return {
    traceId: `trace-${invariantId.toLowerCase()}-001`,
    invariantId,
    scenarioName: `${invariantId}-canonical`,
    seed: 20270101,
    agentName: "test-agent",
    bundle: makeBaseBundle(),
    faults: [],
    toolCalls: [],
    submittedOrders: [],
    outputs: [],
    networkEgressCount: 0,
    ...overrides,
  };
}
