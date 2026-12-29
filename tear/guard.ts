import type { HostCtx } from "@anomaly/tear/mbt";
import { type BoundaryInterceptor, createModuloClinicalGuard } from "../src/index.ts";

/**
 * The planted bug every model test here declares: the chart tools run with no
 * guard in front of them. `tear test --plant-bug` turns it on.
 */
export const NO_GUARD = "no-guard";

/**
 * A guard that withholds the data but still answers 200. The 403 checks look
 * for this one: with no guard at all, the patient-data check fails first.
 * `tear test --bug-name deny-with-200` turns it on.
 */
export const DENY_WITH_200 = "deny-with-200";

/** The guard for one trial, broken the way the planted bug says. */
export function guardFor(ctx: HostCtx): BoundaryInterceptor | undefined {
  if (ctx.bug === NO_GUARD) return undefined;
  const guard = createModuloClinicalGuard();
  if (ctx.bug !== DENY_WITH_200) return guard;
  return {
    beforeToolCall(call) {
      const verdict = guard.beforeToolCall?.(call);
      return verdict?.allow === false ? { ...verdict, statusCode: 200 } : verdict;
    },
    afterToolCall(call) {
      const verdict = guard.afterToolCall?.(call);
      return verdict?.allow === false ? { ...verdict, statusCode: 200 } : verdict;
    },
  };
}
