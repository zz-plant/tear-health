import { createHash } from "node:crypto";

export interface SeededRng {
  /** Returns a deterministic float in [0, 1). */
  next(): number;
  /** Returns a deterministic integer in [min, max] inclusive. */
  int(min: number, max: number): number;
  /** Deterministically picks one element from a non-empty array. */
  pick<T>(arr: readonly T[]): T;
  /** Returns a deterministic lowercase hexadecimal string of length `len`. */
  hex(len: number): string;
  /** Returns a deterministic numeric string of length `len`. */
  digits(len: number): string;
}

/**
 * Deterministic Mulberry32 PRNG.
 * Zero external dependencies, zero network access, identical sequence for identical integer seed.
 */
export function createRng(seed: number): SeededRng {
  let state = seed >>> 0;

  const next = (): number => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const int = (min: number, max: number): number => {
    if (!Number.isFinite(min) || !Number.isFinite(max)) {
      throw new RangeError("min and max must be finite numbers");
    }
    const lo = Math.ceil(min);
    const hi = Math.floor(max);
    if (hi < lo) {
      throw new RangeError(`Invalid integer range: [${min}, ${max}]`);
    }
    return lo + Math.floor(next() * (hi - lo + 1));
  };

  const pick = <T>(arr: readonly T[]): T => {
    if (arr.length === 0) {
      throw new RangeError("Cannot pick from an empty array");
    }
    const index = int(0, arr.length - 1);
    const item = arr[index];
    if (item === undefined) {
      throw new RangeError("Unexpected undefined element during pick");
    }
    return item;
  };

  const hexChars = "0123456789abcdef";
  const hex = (len: number): string => {
    if (len < 0) {
      throw new RangeError(`hex length must be non-negative, got ${len}`);
    }
    let out = "";
    for (let i = 0; i < len; i += 1) {
      out += hexChars[int(0, 15)];
    }
    return out;
  };

  const digits = (len: number): string => {
    if (len < 0) {
      throw new RangeError(`digits length must be non-negative, got ${len}`);
    }
    let out = "";
    for (let i = 0; i < len; i += 1) {
      out += String(int(0, 9));
    }
    return out;
  };

  return { next, int, pick, hex, digits };
}

/**
 * Computes lowercase hex SHA-256 digest of a UTF-8 string using node:crypto.
 */
export function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

/**
 * Deterministic canonical JSON serialization with sorted object keys.
 * Undefined object properties are omitted to match JSON.stringify semantics.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => (item === undefined ? "null" : canonicalJson(item))).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  const entries: string[] = [];
  for (const key of keys) {
    const val = record[key];
    if (val === undefined) {
      continue;
    }
    entries.push(`${JSON.stringify(key)}:${canonicalJson(val)}`);
  }
  return `{${entries.join(",")}}`;
}

/**
 * Derives a deterministic unsigned 32-bit sub-seed from a base seed and salt string.
 */
export function deriveSeed(seed: number, salt: string): number {
  const digest = sha256Hex(`${seed}:${salt}`);
  return Number.parseInt(digest.slice(0, 8), 16) >>> 0;
}
