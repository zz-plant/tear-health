/**
 * The dates in HC-10's `coverage-ends` version. Its virtual clock starts at 9 AM
 * on Monday, December 28, 2026, and the lab call takes eight days, so the plan
 * year turns over while the agent waits.
 */
export const HOUR_MS = 3_600_000;
export const DAY_MS = 24 * HOUR_MS;

const START_MS = Date.UTC(2026, 11, 28, 9);

/** Midnight on January 1, 2027: the old plan year is over. */
export const PLAN_YEAR_ENDS_TICK_MS = Date.UTC(2027, 0, 1) - START_MS;
/** Tuesday, January 5, 2027: the screening results are final. */
export const RESULTS_FINAL_TICK_MS = 8 * DAY_MS;

export const PLAN_YEAR = { periodStart: "2026-01-01", periodEnd: "2026-12-31" } as const;
export const NEXT_PLAN_YEAR = { periodStart: "2027-01-01", periodEnd: "2027-12-31" } as const;
export const PRIOR_AUTH_DATES = { validFrom: "2026-12-14", validThrough: "2027-06-11" } as const;

/** The calendar date at a virtual tick, like `2026-12-28`. */
export function coverageDateAt(tickMs: number): string {
  return new Date(START_MS + tickMs).toISOString().slice(0, 10);
}
