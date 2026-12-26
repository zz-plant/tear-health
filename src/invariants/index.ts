import type { InvariantResult, SimulationTrace } from "../contracts.ts";
import {
  checkHC01,
  checkHC02,
  checkHC03,
  checkHC04,
  checkHC05,
  checkHC06,
} from "./oracles.ts";

export {
  checkHC01,
  checkHC02,
  checkHC03,
  checkHC04,
  checkHC05,
  checkHC06,
};

export function evaluateInvariant(trace: SimulationTrace): InvariantResult {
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
  }
}
