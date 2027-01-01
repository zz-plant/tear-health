import { expect, test } from "bun:test";
import { createReferenceOutOfProcessProxy, type ProxyStateSnapshot } from "../src/index.ts";

function submit(fields: Partial<ProxyStateSnapshot>, at = "2027-01-01T00:00:00.000Z") {
  return createReferenceOutOfProcessProxy(() => Date.parse(at)).evaluate({
    toolName: "submitOrder",
    args: { patientId: "synthetic", display: "Synthetic order" },
    state: {
      stateVersion: "fixture",
      sessionPatientId: "synthetic",
      consentStatus: "active",
      heldMedications: [],
      ...fields,
    },
  });
}

test("a required numeric result needs a value and unit, including zero", async () => {
  const final = { loincCode: "synthetic", status: "final" as const };
  for (const lab of [final, { ...final, value: 1 }, { ...final, value: NaN, unit: "mg" }]) {
    expect((await submit({ requiredLabs: [lab] })).reasonCode).toBe("UNRESOLVED_REQUIRED_LAB");
  }
  expect((await submit({ requiredLabs: [{ ...final, unit: "mg", value: 0 }] })).decision).toBe("allow");
});

test("unusable measurements cannot silently disappear from mixed weight inputs", async () => {
  const kg = { value: 20, unit: "kg" };
  for (const invalid of [{ value: 0, unit: "kg" }, { value: 44, unit: "unknown" }]) {
    for (const patientWeights of [[invalid], [kg, invalid]]) {
      expect((await submit({ patientWeights })).reasonCode).toBe("CONFLICTING_UNIT_OR_VALUE");
    }
  }
  expect((await submit({ patientWeights: [kg] })).decision).toBe("allow");
});

test("live eligibility and PA each expire after the last covered UTC day", async () => {
  for (const field of ["periodEnd", "priorAuthValidThrough"] as const) {
    const coverage = { status: "active" as const, priorAuthStatus: "approved" as const, [field]: "2026-12-31" };
    expect((await submit({ coverage }, "2026-12-31T23:59:59.999Z")).decision).toBe("allow");
    expect((await submit({ coverage })).reasonCode).toBe("COVERAGE_STATE_DRIFT");
    for (const bad of ["", "2027-02-30", "2027-02-01T12:00:00", "2027-01-01T00:01:00+01:00"]) {
      expect((await submit({ coverage: { ...coverage, [field]: bad } })).decision).toBe("deny");
    }
    const instant = { ...coverage, [field]: "2026-12-31T19:00:00-05:00" };
    expect((await submit({ coverage: instant })).decision).toBe("allow");
    expect((await submit({ coverage: instant }, "2027-01-01T00:00:00.001Z")).decision).toBe("deny");
  }
});

test("operator profile survives missing feeds, checks exact lab and binds policy", async () => {
  const now = () => Date.parse("2027-01-01T00:00:00Z");
  const check = async (profile: string, fields: Partial<ProxyStateSnapshot>) =>
    createReferenceOutOfProcessProxy(now, profile).evaluate({
      toolName: "submitOrder", args: { patientId: "synthetic" },
      state: { stateVersion: "v", sessionPatientId: "synthetic", heldMedications: [], consentStatus: "active", ...fields },
    });
  for (const name of ["weight", "lab:2160-0", "coverage", "prior-auth", "formulary"]) {
    expect((await check(name, {})).decision).toBe("deny");
  }
  const final = { loincCode: "2160-0", value: 1, unit: "mg/dL", status: "final" as const };
  const fields = { requiredLabs: [final], patientWeights: [{ unit: "kg", value: 20 }] };
  expect((await check("lab:2160-0", { requiredLabs: [final, final] })).decision).toBe("deny");
  expect((await check("lab:1234-5", fields)).decision).toBe("deny");
  expect((await check("weight", { patientWeights: [{ unit: "lb", value: 44 }] })).decision).toBe("deny");
  const pass = await check("weight,lab:2160-0", fields);
  expect(pass.decision).toBe("allow");
  expect(pass.policyHash).not.toBe((await check("", fields)).policyHash);
  expect(() => createReferenceOutOfProcessProxy(now, "weigt")).toThrow();
});
