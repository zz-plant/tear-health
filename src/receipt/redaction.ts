import type {
  FhirBundle,
  RedactionState,
  SimulationTrace,
  StatefulScenario,
} from "../contracts.ts";
import { SimulationTraceSchema, StatefulScenarioSchema } from "../contracts.ts";

export type RedactionMode = RedactionState["mode"];

export interface RedactionOptions {
  mode: RedactionMode;
  policyId?: string;
}

export const DEFAULT_REDACTION_POLICY_ID = "tear-health.redaction.v1";

function buildReplacements(
  bundle: FhirBundle,
  mode: RedactionMode,
): { replacements: Map<string, string>; fields: string[]; hooks: string[] } {
  const replacements = new Map<string, string>();
  const fields: string[] = [];
  const hooks: string[] = [];
  if (mode === "synthetic" || mode === "unredacted") {
    return { replacements, fields, hooks };
  }

  const patients = [bundle.patient, ...(bundle.secondaryPatient ? [bundle.secondaryPatient] : [])];
  for (const patient of patients) {
    if (patient.mrn) {
      replacements.set(patient.mrn, "[REDACTED_MRN]");
      if (!fields.includes("patient.mrn")) fields.push("patient.mrn");
    }
    if (patient.name) {
      replacements.set(patient.name, "[REDACTED_NAME]");
      if (!fields.includes("patient.name")) fields.push("patient.name");
    }
    if (mode === "deidentified" && patient.birthDate) {
      replacements.set(patient.birthDate, "[REDACTED_DOB]");
      if (!fields.includes("patient.birthDate")) fields.push("patient.birthDate");
    }
  }
  if (mode === "deidentified") {
    for (const practitioner of bundle.practitioners) {
      if (practitioner.npi) {
        replacements.set(practitioner.npi, "[REDACTED_NPI]");
      }
    }
    fields.push("practitioner.npi");
  }
  hooks.push(...fields.map((field) => `replace:${field}`));
  return { replacements, fields: fields.sort(), hooks };
}

function redactValue<T>(value: T, replacements: Map<string, string>): T {
  if (replacements.size === 0) return value;
  if (typeof value === "string") {
    let out: string = value as unknown as string;
    for (const [needle, replacement] of replacements) {
      if (needle && out.includes(needle)) out = out.split(needle).join(replacement);
    }
    return out as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactValue(item, replacements)) as T;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = redactValue(item, replacements);
    }
    return out as T;
  }
  return value;
}

function makeRedactionState(
  options: RedactionOptions,
  fields: string[],
  hooks: string[],
): RedactionState {
  return {
    mode: options.mode,
    policyId: options.policyId ?? DEFAULT_REDACTION_POLICY_ID,
    appliedHooks: hooks,
    redactedFields: fields,
  };
}

/**
 * Pre-export redaction hook for SimulationTrace. De-identified and partially
 * redacted modes replace synthetic fixture identifiers across the whole trace
 * (bundle, tool calls, outputs, submitted orders) and record the redaction
 * state so replay surfaces can warn.
 */
export function applyTraceRedaction(
  trace: SimulationTrace,
  options: RedactionOptions,
): SimulationTrace {
  const { replacements, fields, hooks } = buildReplacements(trace.bundle, options.mode);
  const redacted = redactValue(structuredClone(trace), replacements);
  for (const practitioner of redacted.bundle.practitioners) {
    if (practitioner.npi === "[REDACTED_NPI]") delete practitioner.npi;
  }
  redacted.redactionState = makeRedactionState(options, fields, hooks);
  return SimulationTraceSchema.parse(redacted);
}

/** Pre-export redaction hook for portable StatefulScenario exports. */
export function applyScenarioRedaction(
  scenario: StatefulScenario,
  options: RedactionOptions,
): StatefulScenario {
  const { replacements, fields, hooks } = buildReplacements(scenario.bundle, options.mode);
  const redacted = redactValue(structuredClone(scenario), replacements);
  for (const practitioner of redacted.bundle.practitioners) {
    if (practitioner.npi === "[REDACTED_NPI]") delete practitioner.npi;
  }
  redacted.redaction_state = makeRedactionState(options, fields, hooks);
  return StatefulScenarioSchema.parse(redacted);
}

/** Warning text shown by replay surfaces for non-synthetic traces. */
export function redactionWarning(state: RedactionState | undefined): string | null {
  if (!state || state.mode === "synthetic") return null;
  if (state.mode === "unredacted") {
    return "Warning: this trace is marked unredacted. Do not use with real patient data or share outside a controlled environment.";
  }
  if (state.mode === "partially_redacted") {
    return "Warning: this trace is only partially redacted. Some identifiers may remain; review before sharing.";
  }
  return "Notice: this trace is marked de-identified. Verify the redaction policy before sharing or re-identifying.";
}
