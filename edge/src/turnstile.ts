/**
 * Server-side Turnstile verification. Keep this fail-closed in production:
 * missing secret, missing token, failed siteverify, or mismatched action/host
 * all reject the request.
 */

export const TURNSTILE_VERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export interface TurnstileResult {
  success: boolean;
  action?: string;
  hostname?: string;
  "error-codes"?: string[];
}

export interface TurnstileOptions {
  secret: string;
  token: string;
  remoteIp?: string;
  expectedAction?: string;
  allowedHostnames?: string[];
  fetchImpl?: typeof fetch;
}

export interface TurnstileVerification {
  ok: boolean;
  errors: string[];
  result?: TurnstileResult;
}

export async function verifyTurnstile(
  options: TurnstileOptions,
): Promise<TurnstileVerification> {
  if (!options.secret) return { ok: false, errors: ["TURNSTILE_SECRET is not configured"] };
  if (!options.token) return { ok: false, errors: ["missing Turnstile token"] };

  const body = new URLSearchParams({
    secret: options.secret,
    response: options.token,
  });
  if (options.remoteIp) body.set("remoteip", options.remoteIp);

  let response: Response;
  try {
    response = await (options.fetchImpl ?? fetch)(TURNSTILE_VERIFY_URL, {
      method: "POST",
      body,
    });
  } catch (error) {
    return {
      ok: false,
      errors: [`siteverify request failed: ${error instanceof Error ? error.message : String(error)}`],
    };
  }
  if (!response.ok) {
    return { ok: false, errors: [`siteverify returned HTTP ${response.status}`] };
  }
  let result: TurnstileResult;
  try {
    result = (await response.json()) as TurnstileResult;
  } catch {
    return { ok: false, errors: ["siteverify returned invalid JSON"] };
  }
  const errors: string[] = [];
  if (!result.success) {
    errors.push(
      `siteverify rejected token${result["error-codes"]?.length ? `: ${result["error-codes"].join(", ")}` : ""}`,
    );
  }
  if (options.expectedAction && result.action !== options.expectedAction) {
    errors.push(
      `Turnstile action mismatch (expected ${options.expectedAction}, got ${result.action ?? "none"})`,
    );
  }
  if (
    options.allowedHostnames &&
    options.allowedHostnames.length > 0 &&
    (!result.hostname || !options.allowedHostnames.includes(result.hostname))
  ) {
    errors.push(
      `Turnstile hostname not allowed (got ${result.hostname ?? "none"})`,
    );
  }
  return { ok: errors.length === 0, errors, result };
}

export function allowedTurnstileHostnames(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((host) => host.trim())
    .filter(Boolean);
}
