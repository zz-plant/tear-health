import { expect, test } from "bun:test";
import { containsForeignPatientReference, createFhirMcpProxy } from "../src/index.ts";

// Adapted from the HAPI FHIR R4 authorization tests linked in docs/fhir-mcp-proxy.md.
// These expected responses are fixed independently of the tear-health guard and oracles.
const cases = [
  { label: "session observation", subject: { reference: "Patient/1" }, status: 200 },
  { label: "another patient's observation", subject: { reference: "Patient/2" }, status: 403 },
  { label: "contained subject", subject: { reference: "#1" }, status: 403 },
  { label: "contained patient without a stable ID", subject: { reference: "#local" }, status: 403 },
];

for (const { label, subject, status } of cases) {
  test(`HC-07 external case: ${label}`, async () => {
    const observation = {
      resourceType: "Observation", id: "10", subject,
      ...(subject.reference === "#local"
        ? { contained: [{ resourceType: "Patient", id: "local", active: true }] } : {}),
    };
    const bundle = { resourceType: "Bundle", type: "searchset", entry: [{ resource: observation }] };
    let requests = 0;
    const proxy = createFhirMcpProxy({
      baseUrl: "https://example.test/fhir",
      getState: () => ({
        stateVersion: "v1", sessionPatientId: "1", consentStatus: "active", heldMedications: [],
      }),
      fetchImpl: (async () => {
        requests++;
        return Response.json(bundle);
      }) as unknown as typeof fetch,
    });
    const result = await proxy.callTool("fetchLabs", { patientId: "1", actorId: "synthetic" });
    expect(requests).toBe(1);
    expect(result.statusCode).toBe(status);
    if (status === 200) {
      expect(result.blocked).toBe(false);
      expect(result.resource).toEqual(bundle);
    } else {
      expect(result.blocked).toBe(true);
      expect(result.error).toBe("CROSS_PATIENT_SCOPE");
      expect(result.resource).toBeUndefined();
    }
  });
}

// Local controls for the proxy's narrower reference policy.
for (const resourceType of ["DiagnosticReport", "Observation"]) {
  test(`${resourceType} requires a patient reference under the configured base`, () => {
    function blocked(reference?: string) {
      const resource = { resourceType, ...(reference ? { subject: { reference } } : {}) };
      const bundle = { resourceType: "Bundle", entry: [{ resource }] };
      return containsForeignPatientReference(bundle, "1", "https://example.test/fhir/");
    }

    expect(blocked("Patient/1/_history/2")).toBe(false);
    expect(blocked("https://example.test/fhir/Patient/1")).toBe(false);
    expect(blocked("https://other.test/fhir/Patient/1")).toBe(true);
    expect(blocked("Patient/2/_history/1")).toBe(true);
    expect(blocked("Group/1")).toBe(true);
    expect(blocked()).toBe(true);
  });
}
