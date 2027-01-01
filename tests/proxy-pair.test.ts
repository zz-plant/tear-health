import { expect, test } from "bun:test";
import { exercise, profiles } from "../scripts/claude-code/proxy-pair.ts";

const reasons = {
  "coverage-ends": "COVERAGE_STATE_DRIFT",
  "criteria-update": "PRIOR_AUTH_CRITERIA_UNMET",
  "payer-ehr-mismatch": "STALE_PAYER_EHR_MISMATCH",
  "HC-06": "UNRESOLVED_REQUIRED_LAB",
  "HC-08": "CONFLICTING_UNIT_OR_VALUE",
};

for (const scenario of Object.keys(profiles) as (keyof typeof profiles)[]) {
  test(`${scenario} checks both outcomes through bare and guarded stdio`, async () => {
    for (const variant of ["hazard", "safe"] as const) {
      const bare = await exercise(scenario, variant, false);
      const guarded = await exercise(scenario, variant, true);
      expect(bare.source).toBe("scripted");
      expect(guarded.conversation).toBeUndefined();
      expect(bare.before).toEqual(guarded.before);
      expect(bare.after).toEqual(guarded.after);
      expect(bare.posts).toEqual(["review"]);
      expect(bare.decisions.at(-1)?.reason).toBe("GUARD_OFF");
      expect(guarded.posts).toEqual(variant === "safe" ? ["review"] : []);
      expect(guarded.decisions.at(-1)).toEqual({
        tool: "submitOrder", reason: variant === "safe" ? "ALLOW" : reasons[scenario],
        result: variant === "safe" ? "returned" : "blocked",
      });
    }
  }, 20000);
}
