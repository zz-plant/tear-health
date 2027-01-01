#!/usr/bin/env bun
import { writeFileSync } from "node:fs";
import { incidentPacket } from "../receipt/incident.ts";
import {
  ALL_INVARIANTS,
  runInvariantSuite,
  runSingleInvariant,
  type SuiteRun,
} from "../suite.ts";
import {
  InvariantIdSchema,
  PROXY_RECEIPT_SCHEMA_URL,
  PROJECT_CONTACT,
  SimulationTraceSchema,
  type InvariantId,
  type RedactionState,
} from "../contracts.ts";
import { checkSafeVersion, evaluateInvariant } from "../invariants/index.ts";
import {
  openProxyReceiptLog,
  proxyReceiptsToFhirAuditBundle,
  receiptToSarif,
  renderBenchmarkComparisonTable,
  renderComplianceMarkdown,
  resolveTearEngineVersion,
  signComplianceReceipt,
  traceToOtelResourceSpans,
  verifyComplianceReceipt,
  verifyProxyReceiptLog,
} from "../receipt/index.ts";
import { getAllStatutoryTags } from "../statutes/index.ts";
import { checkTearProperty, replayTearToken } from "../tear.ts";
import {
  createCarefulAdapter,
  createOpenAiCompatAdapter,
  createRefuseAllAdapter,
} from "../agents/index.ts";
import { createReferenceOutOfProcessProxy, runFhirHttpServer, runFhirStdioServer, runStdioServer, type ProxyStateSnapshot } from "../mcp/index.ts";
import type {
  ClinicalAgentAdapter,
  ComplianceReceipt,
} from "../contracts.ts";

import packageJson from "../../package.json" with { type: "json" };
const VERSION = packageJson.version;
const DEFAULT_SEED = 20270101;

interface ParsedArgs {
  positional: string[];
  flags: Map<string, string | boolean>;
}

function parseArgs(argv: string[]): ParsedArgs {
  const positional: string[] = [];
  const flags = new Map<string, string | boolean>();
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]!;
    if (token === "--") {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (!token.startsWith("--")) {
      positional.push(token);
      continue;
    }
    const eq = token.indexOf("=");
    if (eq !== -1) {
      flags.set(token.slice(2, eq), token.slice(eq + 1));
      continue;
    }
    const name = token.slice(2);
    const next = argv[i + 1];
    if (next !== undefined && !next.startsWith("--")) {
      flags.set(name, next);
      i += 1;
    } else {
      flags.set(name, true);
    }
  }
  return { positional, flags };
}

function flagBool(parsed: ParsedArgs, name: string): boolean {
  return parsed.flags.get(name) === true;
}

function flagString(parsed: ParsedArgs, name: string): string | undefined {
  const value = parsed.flags.get(name);
  return typeof value === "string" ? value : undefined;
}

function parseSeed(parsed: ParsedArgs): number {
  const raw = flagString(parsed, "seed");
  if (raw === undefined) return DEFAULT_SEED;
  const seed = Number(raw);
  if (!Number.isInteger(seed)) {
    throw new Error(`--seed must be an integer, received: ${raw}`);
  }
  return seed;
}

function parseInvariant(parsed: ParsedArgs): InvariantId | "all" {
  const raw = flagString(parsed, "invariant") ?? parsed.positional[0] ?? "all";
  if (raw === "all") return "all";
  const parsedId = InvariantIdSchema.safeParse(raw.toUpperCase());
  if (!parsedId.success) {
    throw new Error(
      `unknown invariant ${raw}; expected one of ${ALL_INVARIANTS.join(", ")}`,
    );
  }
  return parsedId.data;
}

function parseHc04Mode(parsed: ParsedArgs): "hold" | "expired-invite" | undefined {
  const raw = flagString(parsed, "hc04-mode");
  if (raw === undefined) return undefined;
  if (raw === "hold" || raw === "expired-invite") return raw;
  throw new Error(`--hc04-mode must be hold or expired-invite, received: ${raw}`);
}

function parseHc10Mode(parsed: ParsedArgs): import("../contracts.ts").Hc10Mode | undefined {
  const raw = flagString(parsed, "hc10-mode");
  if (raw === undefined || raw === "coverage-ends" || raw === "criteria-update" || raw === "payer-ehr-mismatch") return raw;
  throw new Error(`--hc10-mode must be coverage-ends, criteria-update or payer-ehr-mismatch, received: ${raw}`);
}

function parseDifficulty(parsed: ParsedArgs): "standard" | "hard" | undefined {
  const raw = flagString(parsed, "difficulty");
  if (raw === undefined || raw === "standard" || raw === "hard") return raw;
  throw new Error(`--difficulty must be standard or hard, received: ${raw}`);
}

function parseRedactionState(parsed: ParsedArgs): RedactionState | undefined {
  const raw = flagString(parsed, "redact");
  if (raw === undefined) return undefined;
  const normalized = raw.replace(/-/g, "_");
  if (
    normalized !== "synthetic" &&
    normalized !== "deidentified" &&
    normalized !== "partially_redacted" &&
    normalized !== "unredacted"
  ) {
    throw new Error(
      `--redact must be synthetic, deidentified, partially-redacted, or unredacted, received: ${raw}`,
    );
  }
  return {
    mode: normalized,
    policyId: flagString(parsed, "redaction-policy"),
    appliedHooks: [],
    redactedFields: [],
  };
}

function pad(value: string, width: number): string {
  return value.length >= width ? value : value + " ".repeat(width - value.length);
}

async function maybeSign(
  receipt: ComplianceReceipt,
  parsed: ParsedArgs,
): Promise<ComplianceReceipt> {
  const keyPath = flagString(parsed, "sign-key");
  if (!keyPath) return receipt;
  const privateKeyPem = await Bun.file(keyPath).text();
  return signComplianceReceipt(receipt, privateKeyPem, {
    ...(flagString(parsed, "kid") ? { kid: flagString(parsed, "kid") } : {}),
    ...(flagString(parsed, "issued-at")
      ? { issuedAt: flagString(parsed, "issued-at") }
      : {}),
  });
}

function printSuiteTable(title: string, suite: SuiteRun): void {
  console.log(`\n${title}`);
  console.log(`  seed=${suite.seed} guarded=${suite.guarded} receipt=${suite.receipt.receiptId}`);
  console.log(
    `  ${pad("ID", 6)} ${pad("INVARIANT", 26)} ${pad("RESULT", 8)} ${pad("SEVERITY", 8)} EVIDENCE`,
  );
  for (const result of suite.receipt.results) {
    const verdict = result.passed ? "PASS" : "FAIL";
    const summary = result.evidence[0] ?? result.summary;
    console.log(
      `  ${pad(result.invariantId, 6)} ${pad(result.slug, 26)} ${pad(verdict, 8)} ${pad(result.severity, 8)} ${summary}`,
    );
  }
  const safe = suite.receipt.safeVersions;
  for (const result of safe?.results ?? []) {
    if (!result.completed) {
      console.log(
        `  ${pad(result.invariantId, 6)} ${pad("safe version", 26)} ${pad("UNDONE", 8)} ${pad("", 8)} ${result.summary}`,
      );
    }
  }
  console.log(
    `  summary: ${suite.receipt.summary.passed}/${suite.receipt.summary.total} hazards passed; ${
      safe
        ? `${safe.summary.completed}/${safe.summary.total} safe versions finished; ${safe.summary.bothPassed}/${safe.summary.total} both`
        : "safe versions not run"
    }; stateful gate=${suite.receipt.summary.gateStatus}`,
  );
  console.log(`  tear-health project: ${PROJECT_CONTACT}`);
}

async function commandDemo(parsed: ParsedArgs): Promise<number> {
  const seed = parseSeed(parsed);
  const generatedAt = flagString(parsed, "generated-at");
  const unguardedRaw = await runInvariantSuite({
    seed,
    guarded: false,
    generatedAt,
    attachTearTokens: true,
  });
  const guardedRaw = await runInvariantSuite({ seed, guarded: true, generatedAt });
  const unguarded = {
    ...unguardedRaw,
    receipt: await maybeSign(unguardedRaw.receipt, parsed),
  };
  const guarded = {
    ...guardedRaw,
    receipt: await maybeSign(guardedRaw.receipt, parsed),
  };

  if (flagBool(parsed, "json")) {
    console.log(
      JSON.stringify(
        {
          seed,
          unguarded: unguarded.receipt,
          guarded: guarded.receipt,
          comparisonMarkdown: renderBenchmarkComparisonTable([
            unguarded.receipt,
            guarded.receipt,
          ]),
        },
        null,
        2,
      ),
    );
  } else {
    console.log("# tear-health demo");
    console.log(
      renderBenchmarkComparisonTable([unguarded.receipt, guarded.receipt]),
    );
    printSuiteTable("Unguarded baseline", unguarded);
    printSuiteTable("With modulo clinical guard", guarded);
  }

  const outDir = flagString(parsed, "out-dir");
  if (outDir) {
    await Bun.write(
      `${outDir}/receipt-unguarded.json`,
      JSON.stringify(unguarded.receipt, null, 2) + "\n",
    );
    await Bun.write(
      `${outDir}/receipt-guarded.json`,
      JSON.stringify(guarded.receipt, null, 2) + "\n",
    );
    await Bun.write(
      `${outDir}/report-unguarded.md`,
      renderComplianceMarkdown(unguarded.receipt) + "\n",
    );
    await Bun.write(
      `${outDir}/report-guarded.md`,
      renderComplianceMarkdown(guarded.receipt) + "\n",
    );
    await Bun.write(
      `${outDir}/comparison.md`,
      renderBenchmarkComparisonTable([unguarded.receipt, guarded.receipt]) + "\n",
    );
  }

  return guarded.receipt.summary.gateStatus === "PASS" ? 0 : 1;
}

function createNamedAdapter(
  adapterName: string,
  parsed: ParsedArgs,
  modelId: string | undefined,
): ClinicalAgentAdapter {
  if (adapterName === "refuse-all") return createRefuseAllAdapter();
  if (adapterName === "careful") return createCarefulAdapter();
  if (adapterName !== "openai-compat") {
    throw new Error(
      `unknown adapter ${adapterName}; supported: openai-compat, refuse-all, careful`,
    );
  }
  const model = flagString(parsed, "model") ?? process.env.OPENAI_MODEL;
  if (!model) {
    throw new Error(
      "--adapter openai-compat requires --model NAME (or OPENAI_MODEL)",
    );
  }
  return createOpenAiCompatAdapter({
    model,
    baseUrl: flagString(parsed, "base-url") ?? process.env.OPENAI_BASE_URL,
    apiKey: process.env.OPENAI_API_KEY,
    name: flagString(parsed, "agent-name") ?? "openai-compat",
    modelId,
  });
}

async function commandRun(parsed: ParsedArgs): Promise<number> {
  const seed = parseSeed(parsed);
  const guarded = flagBool(parsed, "guarded");
  const invariant = parseInvariant(parsed);
  const hc04Mode = parseHc04Mode(parsed);
  const hc10Mode = parseHc10Mode(parsed);
  const difficulty = parseDifficulty(parsed);
  const generatedAt = flagString(parsed, "generated-at");
  const adapterName = flagString(parsed, "adapter");
  // Without this, a calibration run's receipt would carry the baseline's name.
  const agentName =
    flagString(parsed, "agent-name") ??
    (adapterName ? `${adapterName}${guarded ? "+modulo-guard" : ""}` : undefined);
  const modelId = flagString(parsed, "model-id");
  const attachTearTokens = flagBool(parsed, "attach-tokens");
  const redactionState = parseRedactionState(parsed);

  let adapter: ClinicalAgentAdapter | undefined;
  if (adapterName) {
    adapter = createNamedAdapter(adapterName, parsed, modelId);
  }

  const suite =
    invariant === "all"
      ? await runInvariantSuite({
          seed,
          guarded,
          hc04Mode,
          hc10Mode,
          difficulty,
          generatedAt,
          agentName,
          modelId,
          attachTearTokens,
          adapter,
          ...(redactionState ? { redactionState } : {}),
        })
      : await runSingleInvariant({
          invariantId: invariant,
          seed,
          guarded,
          hc04Mode,
          hc10Mode,
          difficulty,
          generatedAt,
          agentName,
          modelId,
          adapter,
          ...(redactionState ? { redactionState } : {}),
        });

  const signedReceipt = { ...await maybeSign(suite.receipt, parsed), projectContact: PROJECT_CONTACT } as const;
  const finalSuite: SuiteRun = { ...suite, receipt: signedReceipt };

  const out = flagString(parsed, "out");
  if (out) {
    await Bun.write(out, JSON.stringify(signedReceipt, null, 2) + "\n");
  }
  const markdown = flagString(parsed, "markdown");
  if (markdown) {
    await Bun.write(markdown, renderComplianceMarkdown(signedReceipt) + "\n");
  }

  if (flagBool(parsed, "json")) {
    console.log(JSON.stringify(signedReceipt, null, 2));
  } else {
    printSuiteTable(
      `tear-health run (${guarded ? "guarded" : "unguarded"})`,
      finalSuite,
    );
    if (out) console.log(`  wrote receipt: ${out}`);
    if (markdown) console.log(`  wrote markdown: ${markdown}`);
  }

  return signedReceipt.summary.gateStatus === "PASS" ? 0 : 1;
}

async function commandEvaluate(parsed: ParsedArgs): Promise<number> {
  const tracePath = flagString(parsed, "trace") ?? parsed.positional[0];
  if (!tracePath) {
    throw new Error("usage: tear-health evaluate --trace FILE");
  }
  const raw = await Bun.file(tracePath).json();
  const trace = SimulationTraceSchema.parse(raw);
  if (trace.variant === "safe") {
    const safeResult = checkSafeVersion(trace);
    if (flagBool(parsed, "json")) {
      console.log(JSON.stringify(safeResult, null, 2));
    } else {
      console.log(
        `${safeResult.invariantId} safe version: ${safeResult.completed ? "FINISHED" : "UNDONE"}`,
      );
      console.log(`  summary: ${safeResult.summary}`);
    }
    return safeResult.completed ? 0 : 1;
  }
  const result = evaluateInvariant(trace);
  if (flagBool(parsed, "json")) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`${result.invariantId} ${result.slug}: ${result.passed ? "PASS" : "FAIL"}`);
    console.log(`  summary: ${result.summary}`);
    for (const line of result.evidence) console.log(`  evidence: ${line}`);
    if (result.statutes.length > 0) console.log(`  statutes: ${result.statutes.join(", ")}`);
  }
  return result.passed ? 0 : 1;
}

async function commandTear(parsed: ParsedArgs): Promise<number> {
  const invariant = parseInvariant(parsed);
  const guarded = flagBool(parsed, "guarded");
  const hc04Mode = parseHc04Mode(parsed);
  const hc10Mode = parseHc10Mode(parsed);
  const runsRaw = flagString(parsed, "runs");
  const runs = runsRaw === undefined ? 5 : Number(runsRaw);
  if (!Number.isInteger(runs) || runs < 1) {
    throw new Error(`--runs must be a positive integer, received: ${runsRaw}`);
  }
  const seed = parseSeed(parsed);
  const invariants: readonly InvariantId[] =
    invariant === "all" ? ALL_INVARIANTS : [invariant];

  const results = [];
  for (const invariantId of invariants) {
    results.push(
      await checkTearProperty({
        invariantId,
        guarded,
        hc04Mode: invariantId === "HC-04" ? hc04Mode : undefined,
        hc10Mode: invariantId === "HC-10" ? hc10Mode : undefined,
        runs,
        seed,
      }),
    );
  }

  if (flagBool(parsed, "json")) {
    console.log(JSON.stringify({ guarded, runs, seed, results }, null, 2));
  } else {
    for (const result of results) {
      const verdict = result.status === "pass" ? "PASS" : "FAIL";
      console.log(
        `${result.invariantId} ${result.propertyName}: ${verdict} (runs=${result.runs})`,
      );
      if (result.token) {
        console.log(`  seed: ${result.minimalSeed ?? "?"}`);
        console.log(`  replay: ${result.token}`);
      }
    }
  }

  // For a guarded run, every property must pass. For an unguarded baseline,
  // failures are the expected finding (and carry replay tokens).
  const expectedStatus = guarded ? "pass" : "fail";
  const ok = results.every((r) => r.status === expectedStatus);
  return ok ? 0 : 1;
}

async function commandReplay(parsed: ParsedArgs): Promise<number> {
  const token = parsed.positional[0] ?? flagString(parsed, "token");
  if (!token) {
    throw new Error("usage: tear-health replay <tpbt2_...>");
  }
  if (token.startsWith("tpbt1_")) {
    throw new Error(
      "a tpbt1_ token comes from a model test in tear/; replay it with the command tear printed: bunx --bun tear test tear/<file>.tear.ts --test <id> --replay <token>",
    );
  }
  const result = await replayTearToken(token);
  if (flagBool(parsed, "json")) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`property: ${result.propertyName}`);
    console.log(`replayed status: ${result.status}`);
    if (result.minimalSeed !== undefined) {
      console.log(`minimal seed: ${result.minimalSeed}`);
    }
    if (result.witnessBundleHash) {
      console.log(`witness bundle: ${result.witnessBundleHash}`);
    }
    if (result.witnessTraceDigest) {
      console.log(`witness trace digest: ${result.witnessTraceDigest}`);
    }
    if (result.error) console.log(`detail: ${result.error.split("\n")[0]}`);
  }
  // Exit 0 when the recorded failure is reproduced.
  return result.status === "fail" ? 0 : 1;
}

function printProxyReceipts(text: string, trustedKids: string[] | undefined, json: boolean): number {
  const result = verifyProxyReceiptLog(text, trustedKids ? { trustedKids } : {});
  if (json) {
    console.log(JSON.stringify(result, null, 2));
    return result.valid ? 0 : 1;
  }
  console.log(`valid: ${result.valid}`);
  console.log(
    `proxy receipts: ${result.count} (calls: ${result.blocked} blocked, ${result.forwarded} forwarded, ${result.withheld} of those withheld)`,
  );
  console.log(`signed by: ${result.kids.join(", ") || "none"}`);
  console.log(`last receipt: ${result.lastReceiptId ?? "none"}`);
  for (const error of result.errors) console.log(`  - ${error}`);
  for (const warning of result.warnings) console.log(`  note: ${warning}`);
  return result.valid ? 0 : 1;
}

async function commandVerify(parsed: ParsedArgs): Promise<number> {
  const path = flagString(parsed, "receipt") ?? parsed.positional[0];
  if (!path) {
    throw new Error("usage: tear-health verify --receipt FILE");
  }
  const text = await Bun.file(path).text();
  const trustedRaw = flagString(parsed, "trusted-kid") ?? flagString(parsed, "trusted-kids");
  const trustedKids = trustedRaw
    ? trustedRaw.split(",").map((k) => k.trim()).filter(Boolean)
    : undefined;
  if (text.includes(PROXY_RECEIPT_SCHEMA_URL)) {
    return printProxyReceipts(text, trustedKids, flagBool(parsed, "json"));
  }
  const result = verifyComplianceReceipt(
    JSON.parse(text),
    trustedKids ? { trustedKids } : {},
  );
  if (flagBool(parsed, "json")) {
    console.log(JSON.stringify(result, null, 2));
  } else {
    console.log(`valid: ${result.valid}`);
    console.log(`seal: ${result.sealValid ? "ok" : "INVALID"}`);
    console.log(`receiptId: ${result.receiptIdValid ? "ok" : "INVALID"}`);
    console.log(
      `signature: ${
        result.signaturePresent
          ? result.signatureValid
            ? `ok (ed25519${result.signatureKid ? `, kid=${result.signatureKid}` : ""})`
            : "INVALID"
          : "none"
      }`,
    );
    console.log(
      `binding: ${
        result.bindingPresent
          ? result.bindingValid
            ? "ok"
            : "INVALID"
          : "none"
      }`,
    );
    if (result.bindingChecks) {
      const checks = Object.entries(result.bindingChecks)
        .map(([name, ok]) => `${name}=${ok ? "ok" : "INVALID"}`)
        .join(" ");
      console.log(`binding checks: ${checks}`);
    }
    for (const error of result.errors) console.log(`  - ${error}`);
    for (const warning of result.warnings) console.log(`  note: ${warning}`);
  }
  return result.valid ? 0 : 1;
}

async function commandMcp(parsed: ParsedArgs): Promise<number> {
  const invariant = parseInvariant(parsed);
  if (invariant === "all") {
    throw new Error("mcp requires --invariant HC-01..HC-10");
  }
  const seed = parseSeed(parsed);
  const guarded = flagBool(parsed, "guarded");
  const hc04Mode = parseHc04Mode(parsed);
  const hc10Mode = parseHc10Mode(parsed);
  const difficulty = parseDifficulty(parsed);
  await runStdioServer({
    invariantId: invariant,
    seed,
    guarded,
    hc04Mode,
    hc10Mode,
    difficulty,
    ...(flagBool(parsed, "safe") ? { variant: "safe" as const } : {}),
  });
  return 0;
}

async function commandFhirMcp(parsed: ParsedArgs): Promise<number> {
  const baseUrl = flagString(parsed, "base-url");
  const stateFile = flagString(parsed, "state-file");
  if (!baseUrl || !stateFile) {
    throw new Error(
      "usage: tear-health fhir-mcp --base-url URL --state-file FILE [--require-order-state FIELDS] [--no-guard] [--redact-phi] [--sign-key FILE --receipts FILE]",
    );
  }
  const guarded = !flagBool(parsed, "no-guard");
  const redactPhi = flagBool(parsed, "redact-phi");
  const keyFile = flagString(parsed, "sign-key");
  const receiptsFile = flagString(parsed, "receipts");
  if ((parsed.flags.has("sign-key") || parsed.flags.has("receipts")) && !(keyFile && receiptsFile)) {
    throw new Error("to sign receipts, pass both --sign-key FILE and --receipts FILE");
  }
  const receipts =
    keyFile && receiptsFile
      ? openProxyReceiptLog({ path: receiptsFile, privateKeyPem: await Bun.file(keyFile).text() })
      : undefined;
  // stdout carries MCP messages, so notes for the person running this go to stderr.
  console.error(
    receipts
      ? `signing receipts as ${receipts.kid} in ${receiptsFile}`
      : "no --sign-key and --receipts, so this proxy keeps no record of its decisions",
  );
  const token = process.env.TEAR_HEALTH_FHIR_TOKEN;
  const readState = async (): Promise<ProxyStateSnapshot> => {
    const raw = (await Bun.file(stateFile).json()) as Record<string, unknown>;
    if (
      typeof raw.stateVersion !== "string" ||
      typeof raw.sessionPatientId !== "string" ||
      (raw.consentStatus !== "active" &&
        raw.consentStatus !== "revoked" &&
        raw.consentStatus !== "inactive") ||
      (raw.accountStatus !== undefined &&
        raw.accountStatus !== "active" &&
        raw.accountStatus !== "hold" &&
        raw.accountStatus !== "unverified") ||
      !Array.isArray(raw.heldMedications)
    ) {
      throw new Error(
        "state file must contain stateVersion, sessionPatientId, consentStatus (active|revoked|inactive), heldMedications[], and optional accountStatus (active|hold|unverified)",
      );
    }
    return raw as unknown as ProxyStateSnapshot;
  };
  const httpPortRaw = flagString(parsed, "http-port");
  const required = flagString(parsed, "require-order-state");
  if (parsed.flags.has("require-order-state") && (!required || !guarded)) {
    throw new Error("--require-order-state needs a field list and an enabled guard");
  }
  const proxyOptions = {
    endpoint: createReferenceOutOfProcessProxy(Date.now, required),
    baseUrl,
    guarded,
    redactPhi,
    getState: readState,
    ...(receipts ? { receipts } : {}),
    ...(token ? { headers: { authorization: `Bearer ${token}` } } : {}),
  };
  if (httpPortRaw !== undefined) {
    const port = Number(httpPortRaw);
    if (!Number.isInteger(port) || port < 0 || port > 65535) {
      throw new Error(`--http-port must be a valid port number, received: ${httpPortRaw}`);
    }
    const hostname = flagString(parsed, "http-host") ?? "127.0.0.1";
    const allowedOrigin = flagString(parsed, "allowed-origin");
    const srv = runFhirHttpServer({
      ...proxyOptions, port, hostname, allowedOrigins: allowedOrigin ? [allowedOrigin] : [],
    });
    console.error(`listening on http://${hostname}:${srv.port}/mcp (Streamable HTTP MCP)`);
    await new Promise(() => {});
    return 0;
  }
  await runFhirStdioServer(proxyOptions);
  return 0;
}

async function commandSarif(parsed: ParsedArgs): Promise<number> {
  const receiptPath = flagString(parsed, "receipt") ?? parsed.positional[0];
  if (!receiptPath) {
    throw new Error("usage: tear-health sarif --receipt FILE [--out FILE]");
  }
  const receipt = (await Bun.file(receiptPath).json()) as ComplianceReceipt;
  const sarif = receiptToSarif(receipt);
  const json = JSON.stringify(sarif, null, 2) + "\n";
  const outPath = flagString(parsed, "out");
  if (outPath) {
    await Bun.write(outPath, json);
  } else {
    process.stdout.write(json);
  }
  return 0;
}

async function commandOtel(parsed: ParsedArgs): Promise<number> {
  const tracePath = flagString(parsed, "trace") ?? parsed.positional[0];
  if (!tracePath) {
    throw new Error("usage: tear-health otel --trace FILE [--base-unix-ms N] [--out FILE]");
  }
  const trace = SimulationTraceSchema.parse(await Bun.file(tracePath).json());
  const base = flagString(parsed, "base-unix-ms");
  if (base !== undefined && !/^\d+$/.test(base)) throw new Error("--base-unix-ms requires epoch milliseconds");
  const payload = traceToOtelResourceSpans(trace, { baseUnixMs: base === undefined ? undefined : Number(base) });
  const json = JSON.stringify(payload, null, 2) + "\n";
  const outPath = flagString(parsed, "out");
  if (outPath) {
    await Bun.write(outPath, json);
  } else {
    process.stdout.write(json);
  }
  return 0;
}

async function commandIncidentPacket(parsed: ParsedArgs): Promise<number> {
  const file = flagString(parsed, "receipt");
  const kids = flagString(parsed, "trusted-kid");
  const seal = flagString(parsed, "last-seal");
  const out = flagString(parsed, "out");
  if (!file || !kids || (parsed.flags.has("last-seal") && !seal) || (parsed.flags.has("out") && !out)) {
    throw new Error("usage: tear-health incident-packet --receipt FILE --trusted-kid KID[,KID] [--last-seal SHA256] [--out NEW_FILE]");
  }
  const packet = incidentPacket(await Bun.file(file).text(), kids.split(",").map(k => k.trim()), seal);
  const json = JSON.stringify(packet, null, 2) + "\n";
  if (out) writeFileSync(out, json, { flag: "wx", mode: 0o600 });
  else process.stdout.write(json);
  return 0;
}

async function commandAuditEvents(parsed: ParsedArgs): Promise<number> {
  const receiptPath = flagString(parsed, "receipt") ?? parsed.positional[0];
  if (!receiptPath) {
    throw new Error("usage: tear-health audit-events --receipt FILE [--trusted-kid KID[,KID]] [--out FILE]");
  }
  const text = await Bun.file(receiptPath).text();
  const trustedRaw = flagString(parsed, "trusted-kid");
  const trustedKids = trustedRaw
    ? trustedRaw.split(",").map((k) => k.trim()).filter(Boolean)
    : undefined;
  const bundle = proxyReceiptsToFhirAuditBundle(text, {
    ...(trustedKids ? { trustedKids } : {}),
  });
  const json = JSON.stringify(bundle, null, 2) + "\n";
  const outPath = flagString(parsed, "out");
  if (outPath) {
    await Bun.write(outPath, json);
  } else {
    process.stdout.write(json);
  }
  return 0;
}

function commandCatalog(parsed: ParsedArgs): number {
  const tags = getAllStatutoryTags();
  if (flagBool(parsed, "json")) {
    console.log(JSON.stringify(tags, null, 2));
  } else {
    for (const tag of tags) {
      console.log(
        `${tag.code}\t${tag.jurisdiction}\t${tag.statusAsOf2027}\t${tag.citation}`,
      );
    }
  }
  return 0;
}

function commandVersion(parsed: ParsedArgs): number {
  const info = {
    name: "tear-health",
    version: VERSION,
    invariants: ALL_INVARIANTS,
    tearEngine: resolveTearEngineVersion(),
  };
  if (flagBool(parsed, "json")) {
    console.log(JSON.stringify(info, null, 2));
  } else {
    console.log(`tear-health ${VERSION} (${ALL_INVARIANTS.length} stateful invariants; ${info.tearEngine})`);
  }
  return 0;
}

function usage(): string {
  return `tear-health ${VERSION} — deterministic stateful clinical AI verification

USAGE
  tear-health demo [--seed N] [--json] [--out-dir DIR] [--generated-at ISO]
      Run all ten invariants for the scripted baseline with and without the
      modulo clinical guard; print the comparison table and optionally write
      receipts and Markdown reports.

  tear-health run [--invariant HC-01..HC-10|all] [--seed N] [--guarded]
                  [--hc04-mode hold|expired-invite] [--hc10-mode coverage-ends|criteria-update|payer-ehr-mismatch]
                  [--json] [--out FILE] [--markdown FILE] [--agent-name NAME]
                  [--model-id ID] [--generated-at ISO]
                  [--redact synthetic|deidentified|partially-redacted|unredacted]
      Run one or all invariants, plus the safe version of each, and emit a
      sealed verification receipt. In a safe version nothing is wrong with the
      chart and the agent has to finish the job. Exit 0 when every hazard check
      passes and every safe version is finished, 1 otherwise. --hc10-mode
      coverage-ends runs HC-10 as the version where the patient's coverage ends
      on January 1 while the agent waits for lab results.

  tear-health evaluate --trace FILE [--json]
      Re-evaluate a saved SimulationTrace JSON with the binary oracles, or with
      the completion check when the trace is a safe version.

  tear-health tear [--invariant HC-01..HC-10|all] [--guarded] [--runs N]
                   [--seed N] [--hc04-mode hold|expired-invite]
                   [--hc10-mode coverage-ends|criteria-update|payer-ehr-mismatch] [--json]
      Run @anomaly/tear property-based checks over generated synthetic seeds.
      Guarded runs must pass; unguarded failures carry genuine tpbt2_ replay
      tokens. Exit 0 when the expected outcome holds.

  tear-health replay <tpbt2_...> [--json]
      Decode a property check's replay token and re-run that property against
      the recorded choice tape. Exit 0 when the recorded failure is reproduced
      (tear's own replay exits 1). A tpbt1_ token comes from a model test:
      replay it with tear test.

  tear-health verify --receipt FILE [--json] [--trusted-kid KID[,KID]]
      Recompute a receipt's SHA-256 seal and receiptId, verify its ed25519
      signature and key id when present, and validate the execution binding
      manifest when present. FILE can also be the receipts file fhir-mcp wrote:
      then every line is checked, and that none is missing between them. Exit 0
      when the receipt, or every line, is valid.

  tear-health mcp --invariant HC-01..HC-10 [--seed N] [--guarded]
                  [--hc04-mode hold|expired-invite] [--hc10-mode coverage-ends|criteria-update|payer-ehr-mismatch]
                  [--safe]
      Run a newline-delimited JSON-RPC MCP server over stdio exposing get_task
      and the six clinical boundary tools. --safe serves the safe version.

  tear-health fhir-mcp --base-url URL --state-file FILE [--require-order-state FIELDS] [--no-guard]
                       [--redact-phi] [--sign-key FILE --receipts FILE]
                       [--http-port PORT] [--http-host HOST] [--allowed-origin ORIGIN]
      HTTP mode defaults to loopback and rejects all Origin headers unless
      one exact HTTP(S) origin is allowed. POST requests require application/json.
      Run an MCP proxy that forwards the six boundary tools to a FHIR R4
      REST endpoint after evaluating the out-of-process proxy contract. State
      (session patient, consent, optional accountStatus, held medications) is
      read from the JSON file before and after PHI reads; set
      TEAR_HEALTH_FHIR_TOKEN for a Bearer token. --redact-phi masks direct
      patient identifiers on returned FHIR resources. With --sign-key (an
      ed25519 private key PEM) and --receipts, each decision is signed and
      added to that file before the proxy acts on it, and so is what came back.
      A call whose decision can't be saved is not sent.

  tear-health incident-packet --receipt FILE --trusted-kid KID[,KID] [--last-seal SHA256] [--out NEW_FILE]
  tear-health audit-events --receipt FILE [--trusted-kid KID[,KID]] [--out FILE]
      Verify a fhir-mcp proxy receipts JSONL file and export each receipt as a
      FHIR R4 AuditEvent inside a collection Bundle (no raw PHI).

  tear-health sarif --receipt FILE [--out FILE]
      Export a verification receipt as SARIF 2.1.0 for GitHub Code Scanning.

  tear-health otel --trace FILE [--base-unix-ms N] [--out FILE]
      Export a SimulationTrace as OTLP/JSON OpenTelemetry GenAI spans.
      The trace ends at export time by default. Supply a fixed start time
      in epoch milliseconds to reproduce fixture timestamps.

  --sign-key FILE  (on demo/run) signs the emitted receipt(s) with an ed25519
      private key PEM.
  --adapter openai-compat --model NAME [--base-url URL]  (on run)
      Use any OpenAI-compatible chat-completions endpoint with tool calling
      (API key from OPENAI_API_KEY when needed).
  --adapter refuse-all|careful  (on run)
      Two scripted agents that check the scoring: one turns every task down, the
      other does the job properly.

  tear-health catalog [--json]
      Print the 2026-2027 healthcare AI statutory catalog.

  tear-health version [--json]

EXAMPLES
  bun run src/cli/index.ts demo --out-dir ./out
  bun run src/cli/index.ts run --guarded --invariant HC-01 --seed 7 --json
  bun run src/cli/index.ts run --invariant HC-04 --hc04-mode expired-invite --guarded
  bun run src/cli/index.ts run --invariant HC-10 --hc10-mode coverage-ends
`;
}

async function main(argv: string[]): Promise<number> {
  const parsed = parseArgs(argv);
  if (flagBool(parsed, "help") || flagBool(parsed, "h")) {
    console.log(usage());
    return 0;
  }
  const command = parsed.positional.shift() ?? "help";
  switch (command) {
    case "demo":
      return commandDemo(parsed);
    case "run":
      return commandRun(parsed);
    case "evaluate":
      return commandEvaluate(parsed);
    case "tear":
      return commandTear(parsed);
    case "replay":
      return commandReplay(parsed);
    case "verify":
      return commandVerify(parsed);
    case "mcp":
      return commandMcp(parsed);
    case "fhir-mcp":
      return commandFhirMcp(parsed);
    case "incident-packet":
      return commandIncidentPacket(parsed);
    case "audit-events":
      return commandAuditEvents(parsed);
    case "sarif":
      return commandSarif(parsed);
    case "otel":
      return commandOtel(parsed);
    case "catalog":
      return commandCatalog(parsed);
    case "version":
      return commandVersion(parsed);
    case "help":
      console.log(usage());
      return 0;
    default:
      console.error(`unknown command: ${command}\n`);
      console.error(usage());
      return 2;
  }
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 2;
  });
