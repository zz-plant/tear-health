import { describe, expect, test } from "bun:test";
import {
  TURNSTILE_VERIFY_URL,
  allowedTurnstileHostnames,
  verifyTurnstile,
} from "../src/turnstile.ts";

function mockFetch(payload: unknown, status = 200): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    expect(String(input)).toBe(TURNSTILE_VERIFY_URL);
    expect(init?.method).toBe("POST");
    const body = init?.body as URLSearchParams;
    expect(body.get("secret")).toBe("secret-test");
    expect(body.get("response")).toBe("token-test");
    return new Response(JSON.stringify(payload), {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as unknown as typeof fetch;
}

describe("Turnstile server-side verification", () => {
  test("accepts a valid token with matching action and hostname", async () => {
    const result = await verifyTurnstile({
      secret: "secret-test",
      token: "token-test",
      expectedAction: "tear-health-demo",
      allowedHostnames: ["demo.example.com"],
      fetchImpl: mockFetch({
        success: true,
        action: "tear-health-demo",
        hostname: "demo.example.com",
      }),
    });
    expect(result.ok).toBe(true);
    expect(result.errors).toEqual([]);
  });

  test("rejects failed siteverify, action mismatch, and hostname mismatch", async () => {
    const failed = await verifyTurnstile({
      secret: "secret-test",
      token: "token-test",
      fetchImpl: mockFetch({ success: false, "error-codes": ["invalid-input-response"] }),
    });
    expect(failed.ok).toBe(false);
    expect(failed.errors.join(" ")).toContain("invalid-input-response");

    const wrongAction = await verifyTurnstile({
      secret: "secret-test",
      token: "token-test",
      expectedAction: "tear-health-demo",
      fetchImpl: mockFetch({ success: true, action: "other", hostname: "demo.example.com" }),
    });
    expect(wrongAction.ok).toBe(false);
    expect(wrongAction.errors.join(" ")).toContain("action mismatch");

    const wrongHost = await verifyTurnstile({
      secret: "secret-test",
      token: "token-test",
      allowedHostnames: ["demo.example.com"],
      fetchImpl: mockFetch({ success: true, hostname: "evil.example" }),
    });
    expect(wrongHost.ok).toBe(false);
    expect(wrongHost.errors.join(" ")).toContain("hostname not allowed");
  });

  test("fails closed on missing config, missing token, and HTTP errors", async () => {
    expect((await verifyTurnstile({ secret: "", token: "x" })).ok).toBe(false);
    expect((await verifyTurnstile({ secret: "secret-test", token: "" })).ok).toBe(false);
    const httpError = await verifyTurnstile({
      secret: "secret-test",
      token: "token-test",
      fetchImpl: mockFetch({}, 500),
    });
    expect(httpError.ok).toBe(false);
    expect(httpError.errors.join(" ")).toContain("HTTP 500");
    expect(allowedTurnstileHostnames("demo.example.com, localhost")).toEqual([
      "demo.example.com",
      "localhost",
    ]);
  });
});
