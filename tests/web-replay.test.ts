import { describe, expect, test } from "bun:test";
import { decodeTpbt, replayTearTokenInBrowser } from "../src/web/replay.ts";
import { replayTearToken } from "../src/tear.ts";

const PINNED_TOKEN =
  "tpbt2_VFBCVAIAOgsAsEm2ZQYBAgEbdGVhci1oZWFsdGguSEMtMDEudW5ndWFyZGVkAxCfz9r4BAGICKx_hvps-wwBAQDAhD0AAQAAAZvl1ao";

describe("browser replay", () => {
  test("decodes a tpbt2 token into identity, seed, and tape", () => {
    const decoded = decodeTpbt(PINNED_TOKEN);
    expect(decoded.version).toBe(2);
    expect(decoded.identity.name).toBe("tear-health.HC-01.unguarded");
    expect(decoded.identity.id).toBe("9fcfdaf804018808ac7f86fa6cfb0c01");
    expect(decoded.tape.atoms).toEqual([
      { value: "0", width: "1000000", shrinkToward: "0" },
    ]);
    expect(decoded.tape.spans).toEqual([{ kind: 0, start: 0, end: 1 }]);
  });

  test("re-runs the scenario and matches the CLI witness digest", async () => {
    const browser = await replayTearTokenInBrowser(PINNED_TOKEN);
    const cli = await replayTearToken(PINNED_TOKEN);
    expect(browser.passed).toBe(false);
    expect(browser.invariantId).toBe("HC-01");
    expect(browser.minimalSeed).toBe(cli.minimalSeed ?? -1);
    expect(browser.bundleHash).toBe(cli.witnessBundleHash ?? "");
    expect(browser.traceDigest).toBe(cli.witnessTraceDigest ?? "");
    expect(browser.summary).toContain("Consent revoked");
  });

  test("rejects a non-tear-health identity", () => {
    expect(() => decodeTpbt("cce1_abc")).toThrow();
  });
});
