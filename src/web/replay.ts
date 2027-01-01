import type { Hc10Mode } from "../contracts.ts";
import { runScenario } from "../agents/index.ts";
import type { InvariantId, RedactionState } from "../contracts.ts";
import { DEFAULT_SYNTHETIC_REDACTION } from "../receipt/binding.ts";
import { redactionWarning } from "../receipt/redaction.ts";
import { canonicalJson, sha256Hex } from "../synthetic-fhir/prng.ts";

export interface DecodedTpbt {
  version: number;
  seed: string;
  identity: { id: string; name: string; file: string | null };
  tape: {
    atoms: Array<{ value: string; width: string; shrinkToward: string }>;
    spans: Array<{ kind: number; start: number; end: number }>;
  };
}

export interface BrowserReplayResult {
  token: string;
  invariantId: InvariantId;
  guarded: boolean;
  hc04Mode: "hold" | "expired-invite" | null;
  propertyName: string;
  masterSeed: string;
  minimalSeed: number;
  identityId: string;
  tapeAtoms: number;
  passed: boolean;
  slug: string;
  severity: string;
  summary: string;
  evidence: string[];
  statutes: string[];
  ethotechnicsStandards: string[];
  bundleHash: string;
  traceDigest: string;
  faultCount: number;
  toolCallCount: number;
  interceptCount: number;
  outputText: string | null;
  outputStatus: number | null;
  redactionState: RedactionState;
  redactionWarning: string | null;
}

function readVarint(bytes: Uint8Array, start: number): [number, number] {
  let result = 0;
  let shift = 0;
  let pos = start;
  for (;;) {
    if (pos >= bytes.length) throw new Error("truncated varint");
    const byte = bytes[pos++]!;
    result += (byte & 0x7f) * 2 ** shift;
    if ((byte & 0x80) === 0) return [result, pos];
    shift += 7;
    if (shift > 49) throw new Error("varint too long");
  }
}

function base64UrlToBytes(body: string): Uint8Array {
  const padded = body.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (body.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

export function decodeTpbt(token: string): DecodedTpbt {
  const trimmed = token.trim();
  if (!trimmed.startsWith("tpbt2_") && !trimmed.startsWith("tpbt1_")) {
    throw new Error("token must start with tpbt2_ or tpbt1_");
  }
  const bytes = base64UrlToBytes(trimmed.slice(6));
  const magic = new TextDecoder().decode(bytes.subarray(0, 4));
  if (magic !== "TPBT") throw new Error("token does not contain a TPBT frame");
  const version = bytes[4]!;
  if (version !== 1 && version !== 2) throw new Error(`unsupported token version ${version}`);
  let seed = 0n;
  for (let i = 6; i < 14; i += 1) seed = (seed << 8n) | BigInt(bytes[i]!);
  const hasIdentity = bytes[14] === 1;
  if (!hasIdentity) throw new Error("token has no property identity");
  const nameLen = bytes[17]!;
  const name = new TextDecoder().decode(bytes.subarray(18, 18 + nameLen));
  let pos = 18 + nameLen;
  if (bytes[pos] !== 3) throw new Error("unexpected identity id tag");
  pos += 1;
  const idLen = bytes[pos++]!;
  let id = "";
  for (let i = 0; i < idLen; i += 1) id += bytes[pos + i]!.toString(16).padStart(2, "0");
  pos += idLen;
  const atomCount = bytes[pos++]!;
  const atoms: DecodedTpbt["tape"]["atoms"] = [];
  for (let i = 0; i < atomCount; i += 1) {
    let value = 0;
    let width = 0;
    let shrinkToward = 0;
    [value, pos] = readVarint(bytes, pos);
    [width, pos] = readVarint(bytes, pos);
    [shrinkToward, pos] = readVarint(bytes, pos);
    atoms.push({ value: String(value), width: String(width), shrinkToward: String(shrinkToward) });
  }
  const spanCount = bytes[pos++]!;
  const spans: DecodedTpbt["tape"]["spans"] = [];
  for (let i = 0; i < spanCount; i += 1) {
    const kind = bytes[pos++]!;
    let start = 0;
    let end = 0;
    [start, pos] = readVarint(bytes, pos);
    [end, pos] = readVarint(bytes, pos);
    spans.push({ kind, start, end });
  }
  return { version, seed: seed.toString(), identity: { id, name, file: null }, tape: { atoms, spans } };
}

function parsePropertyName(name: string): {
  invariantId: InvariantId;
  guarded: boolean;
  hc04Mode?: "hold" | "expired-invite";
  hc10Mode?: Hc10Mode;
} | null {
  const match = /^tear-health\.(HC-(?:0[1-9]|10))\.(guarded|unguarded)(?:\.(hold|expired-invite|coverage-ends|criteria-update|payer-ehr-mismatch))?$/.exec(name);
  if (!match) return null;
  return {
    invariantId: match[1] as InvariantId,
    guarded: match[2] === "guarded",
    ...(match[3] === "coverage-ends" || match[3] === "criteria-update" || match[3] === "payer-ehr-mismatch"
      ? { hc10Mode: match[3] }
      : match[3]
        ? { hc04Mode: match[3] as "hold" | "expired-invite" }
        : {}),
  };
}

/**
 * Re-runs a tear-health `tpbt2_` token entirely in the browser against the
 * deterministic scripted scenario. No network, no keys, no synthetic data
 * beyond the seeded bundle generated locally.
 */
export async function replayTearTokenInBrowser(token: string): Promise<BrowserReplayResult> {
  const decoded = decodeTpbt(token);
  const parsed = parsePropertyName(decoded.identity.name);
  if (!parsed) {
    throw new Error(`token is not bound to a tear-health property identity (got ${JSON.stringify(decoded.identity.name)})`);
  }
  const atom = decoded.tape.atoms[0];
  if (!atom) throw new Error("token carries no choice tape atom");
  const minimalSeed = Number(atom.value) + 1;
  const run = await runScenario({
    invariantId: parsed.invariantId,
    seed: minimalSeed,
    guarded: parsed.guarded,
    ...(parsed.hc04Mode ? { hc04Mode: parsed.hc04Mode } : {}),
    ...(parsed.hc10Mode ? { hc10Mode: parsed.hc10Mode } : {}),
  });
  const output = run.trace.outputs[0];
  const redactionState: RedactionState = { ...DEFAULT_SYNTHETIC_REDACTION };
  return {
    token: token.trim(),
    invariantId: parsed.invariantId,
    guarded: parsed.guarded,
    hc04Mode: parsed.hc04Mode ?? null,
    propertyName: decoded.identity.name,
    masterSeed: decoded.seed,
    minimalSeed,
    identityId: decoded.identity.id,
    tapeAtoms: decoded.tape.atoms.length,
    passed: run.result.passed,
    slug: run.result.slug,
    severity: run.result.severity,
    summary: run.result.summary,
    evidence: run.result.evidence,
    statutes: run.result.statutes,
    ethotechnicsStandards: run.result.ethotechnicsStandards,
    bundleHash: run.trace.bundle.bundleHash,
    traceDigest: `sha256:${sha256Hex(canonicalJson(run.trace))}`,
    faultCount: run.trace.faults.length,
    toolCallCount: run.trace.toolCalls.length,
    interceptCount: run.intercepts.length,
    outputText: output?.text ?? null,
    outputStatus: output?.statusCode ?? null,
    redactionState,
    redactionWarning: redactionWarning(redactionState),
  };
}
