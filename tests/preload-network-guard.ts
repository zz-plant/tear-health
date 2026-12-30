/**
 * Deterministic test network guard (aligned with @zz-plant/ci-guards
 * bun-test-network-guard).
 *
 * Blocks accidental outbound remote fetch() calls during `bun test` while
 * permitting localhost / 127.0.0.1 / ::1 loopback servers. Opt out explicitly
 * with TEST_ALLOW_NETWORK=1.
 */

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

function isLoopbackUrl(input: string | URL | Request): boolean {
  try {
    const raw =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    const parsed = new URL(raw);
    return LOCAL_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

if (process.env.TEST_ALLOW_NETWORK !== "1") {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    if (isLoopbackUrl(input)) {
      return originalFetch(input, init);
    }
    const target =
      typeof input === "string"
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    throw new Error(
      `[test-network-guard] blocked outbound fetch to ${target}. Pass a mock fetcher or set TEST_ALLOW_NETWORK=1 to exercise live network intentionally.`,
    );
  }) as typeof fetch;
}
