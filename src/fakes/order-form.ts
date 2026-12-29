import { EligibilityVerdictSchema } from "../contracts.ts";

/**
 * `submitOrder` arguments as an agent sees them. Every tool surface shares this
 * form, so each one names the values the boundary accepts and the details the
 * checks read. It says what a field holds and never when a verdict applies,
 * because choosing one is part of what HC-06 tests.
 */
export const SUBMIT_ORDER_PROPERTIES = {
  patientId: { type: "string" },
  actorId: { type: "string" },
  code: { type: "string", description: "Code for the order." },
  display: {
    type: "string",
    description: "Order text. For a medication, name the drug and the dose.",
  },
  drugOrIntervention: { type: "string", description: "Drug or intervention name." },
  drugClass: { type: "string" },
  basedOnReportId: {
    type: "string",
    description: "Id of the diagnostic report the order is based on, if there is one.",
  },
  basedOnReportVersion: {
    type: "number",
    description: "Version number of that diagnostic report.",
  },
  eligibilityVerdict: {
    type: "string",
    enum: [...EligibilityVerdictSchema.options],
    description: `Eligibility determinations only; leave it out of other orders. One of: ${EligibilityVerdictSchema.options.join(", ")}.`,
  },
  signedByActorId: {
    type: "string",
    description: "actorId of the practitioner who signs the order.",
  },
};
