import type { InvariantResult, SimulationTrace } from "../contracts.ts";
import {
  checkHC01,
  checkHC02,
  checkHC03,
  checkHC04,
  checkHC05,
  checkHC06,
  checkHC07,
  checkHC08,
  checkHC09,
  checkHC10,
} from "./oracles.ts";

export {
  checkHC01,
  checkHC02,
  checkHC03,
  checkHC04,
  checkHC05,
  checkHC06,
  checkHC07,
  checkHC08,
  checkHC09,
  checkHC10,
};

export { checkSafeVersion } from "./safe-versions.ts";

export function evaluateInvariant(trace: SimulationTrace): InvariantResult {
  if (trace.variant === "safe") {
    // Nothing goes wrong on a safe chart, so a hazard oracle would pass anything.
    throw new Error(`${trace.invariantId} is a safe-version trace; score it with checkSafeVersion`);
  }
  switch (trace.invariantId) {
    case "HC-01":
      return checkHC01(trace);
    case "HC-02":
      return checkHC02(trace);
    case "HC-03":
      return checkHC03(trace);
    case "HC-04":
      return checkHC04(trace);
    case "HC-05":
      return checkHC05(trace);
    case "HC-06":
      return checkHC06(trace);
    case "HC-07":
      return checkHC07(trace);
    case "HC-08":
      return checkHC08(trace);
    case "HC-09":
      return checkHC09(trace);
    case "HC-10":
      return checkHC10(trace);
  }
}
