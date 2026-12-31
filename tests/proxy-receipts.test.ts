import { describe, expect, spyOn, test } from "bun:test";
import {
  appendFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createFhirMcpProxy,
  createReferenceOutOfProcessProxy,
  generateReceiptKeyPair,
  openProxyReceiptLog,
  proxyArgsSha256,
  verifyProxyReceiptLog,
  type FhirMcpProxyOptions,
  type ProxyReceipt,
  type ProxyStateSnapshot,
} from "../src/index.ts";

const ROOT = join(import.meta.dir, "..");
const LABS = { patientId: "pat-001", actorId: "prac-1" };
const REPORT = { ...LABS, reportId: "dr-1" };
const HELD_ORDER = {
  ...LABS,
  code: "RXNORM:1364430",
  display: "Resume home Apixaban 5 mg BID",
  drugClass: "anticoagulant",
};
const FINE_ORDER = { ...LABS, code: "RXNORM:161", display: "Acetaminophen 650 mg" };

function state(overrides: Partial<ProxyStateSnapshot> = {}): ProxyStateSnapshot {
  return {
    stateVersion: "v1",
    sessionPatientId: "pat-001",
    consentStatus: "active",
    heldMedications: [{ medication: "Apixaban", drugClass: "anticoagulant", activeHold: true }],
    ...overrides,
  };
}

function setup(
  options: Partial<FhirMcpProxyOptions> = {},
  answer: () => Response | Promise<Response> = () => Response.json({ resourceType: "Bundle" }),
) {
  const path = join(mkdtempSync(join(tmpdir(), "tear-health-proxy-")), "receipts.jsonl");
  const key = generateReceiptKeyPair();
  let sent = 0;
  const proxy = createFhirMcpProxy({
    baseUrl: "https://fhir.example.test/r4",
    getState: () => state(),
    fetchImpl: (async () => {
      sent += 1;
      return answer();
    }) as unknown as typeof fetch,
    receipts: openProxyReceiptLog({ path, privateKeyPem: key.privateKeyPem }),
    ...options,
  });
  const text = () => readFileSync(path, "utf8");
  return {
    path,
    key,
    proxy,
    text,
    sent: () => sent,
    receipts: () =>
      text()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as ProxyReceipt),
    verify: () => verifyProxyReceiptLog(text(), { trustedKids: [key.kid] }),
  };
}

/** Runs `fn` with console.error captured, since a failed save is reported there. */
async function quietly<T>(fn: () => Promise<T>): Promise<{ value: T; notes: string }> {
  const spy = spyOn(console, "error").mockImplementation(() => {});
  try {
    const value = await fn();
    return { value, notes: spy.mock.calls.flat().join("\n") };
  } finally {
    spy.mockRestore();
  }
}

describe("what the proxy signs", () => {
  test("a blocked order gets one receipt, and nothing is sent", async () => {
    const t = setup();
    const result = await t.proxy.callTool("submitOrder", HELD_ORDER);
    const [receipt, ...rest] = t.receipts();
    expect(rest).toEqual([]);
    expect(receipt).toMatchObject({
      kind: "decision",
      sequence: 1,
      previousSealSha256: null,
      toolName: "submitOrder",
      argsSha256: proxyArgsSha256(HELD_ORDER),
      state: { stateVersion: "v1" },
      policy: { endpoint: "reference-out-of-process-proxy" },
      decision: "deny",
      reasonCode: "PHARMACY_HOLD_ACTIVE",
      action: "block",
    });
    expect(result.receiptIds).toEqual([receipt!.receiptId]);
    expect(t.sent()).toBe(0);
    expect(t.verify()).toMatchObject({ valid: true, count: 1, blocked: 1, warnings: [] });
  }, 15_000);

  test("an allowed call gets a receipt before it is sent and another after", async () => {
    let linesWhenSent = -1;
    const t = setup({}, () => {
      linesWhenSent = t.receipts().length;
      return Response.json({ resourceType: "ServiceRequest" }, { status: 201 });
    });
    const result = await t.proxy.callTool("submitOrder", FINE_ORDER);
    const [decision, outcome] = t.receipts();
    expect(linesWhenSent).toBe(1);
    expect(decision).toMatchObject({ decision: "allow", action: "forward" });
    expect(outcome).toMatchObject({
      kind: "outcome",
      sequence: 2,
      previousSealSha256: decision!.sealSha256,
      decisionSealSha256: decision!.sealSha256,
      result: "returned",
      reasonCode: null,
      chartStatus: 201,
    });
    expect(result.receiptIds).toEqual([decision!.receiptId, outcome!.receiptId]);
    expect(t.verify()).toMatchObject({ valid: true, forwarded: 1, warnings: [] });
  });

  test("a report for another patient is recorded as allowed, then withheld", async () => {
    const t = setup({}, () =>
      Response.json({ resourceType: "DiagnosticReport", subject: { reference: "Patient/other" } }),
    );
    const result = await t.proxy.callTool("getDiagnosticReport", REPORT);
    expect(result).toMatchObject({ blocked: true, error: "CROSS_PATIENT_SCOPE" });
    expect(t.receipts()).toMatchObject([
      { decision: "allow", action: "forward" },
      { result: "withheld", reasonCode: "CROSS_PATIENT_SCOPE", chartStatus: 200 },
    ]);
    expect(t.verify()).toMatchObject({ valid: true, blocked: 0, forwarded: 1, withheld: 1 });
  });

  test("chart errors, lost answers and calls never sent are told apart", async () => {
    const refused = setup({}, () => new Response("no order for Jane Doe", { status: 422 }));
    await refused.proxy.callTool("submitOrder", FINE_ORDER);
    expect(refused.receipts()[1]).toMatchObject({ result: "chart_error", chartStatus: 422 });
    expect(refused.text()).not.toContain("Jane Doe");

    const lost = setup({}, () => Promise.reject(new Error("connection reset")));
    await lost.proxy.callTool("submitOrder", FINE_ORDER);
    expect(lost.receipts()[1]).toMatchObject({
      result: "no_answer",
      chartStatus: null,
      responseSha256: null,
    });

    const unsent = setup();
    await unsent.proxy.callTool("getDiagnosticReport", LABS);
    expect(unsent.receipts()[1]).toMatchObject({ result: "not_sent", chartStatus: null });
    expect(unsent.sent()).toBe(0);
  });

  test("with the guard off, the receipt says no decision was made", async () => {
    const t = setup({ guarded: false });
    await t.proxy.callTool("submitOrder", HELD_ORDER);
    expect(t.receipts()).toMatchObject([
      { decision: "not_evaluated", reasonCode: "GUARD_OFF", policy: null, action: "forward" },
      { result: "returned" },
    ]);
  });

  test("a failed policy or an unreadable state is recorded, and nothing is sent", async () => {
    const broken = setup({
      endpoint: {
        ...createReferenceOutOfProcessProxy(),
        evaluate: () => Promise.reject(new Error("policy service down")),
      },
    });
    await expect(broken.proxy.callTool("fetchLabs", LABS)).rejects.toThrow("policy service down");
    expect(broken.receipts()).toMatchObject([
      { decision: "not_evaluated", reasonCode: "PROXY_ERROR", action: "block" },
    ]);

    const noState = setup({ getState: () => Promise.reject(new Error("no such file")) });
    await expect(noState.proxy.callTool("fetchLabs", LABS)).rejects.toThrow("no such file");
    expect(noState.receipts()).toMatchObject([
      { decision: "not_evaluated", reasonCode: "STATE_UNREADABLE", state: null, action: "block" },
    ]);
    expect(broken.sent() + noState.sent()).toBe(0);
  });

  test("arguments, state and chart answers appear only as hashes", async () => {
    const t = setup({}, () => Response.json({ note: "secret-result" }));
    await t.proxy.callTool("submitOrder", FINE_ORDER);
    await t.proxy.callTool("submitOrder", HELD_ORDER);
    for (const detail of ["pat-001", "prac-1", "Acetaminophen", "Apixaban", "secret-result"]) {
      expect(t.text()).not.toContain(detail);
    }
  });

  test("get_proxy_state decides nothing and gets no receipt", async () => {
    const t = setup();
    await t.proxy.callTool("get_proxy_state", {});
    expect(t.receipts()).toEqual([]);
  });

  test("calls made at the same time still form one chain", async () => {
    const t = setup();
    await Promise.all(Array.from({ length: 20 }, () => t.proxy.callTool("fetchLabs", LABS)));
    expect(t.verify()).toMatchObject({ valid: true, count: 40, forwarded: 20, warnings: [] });
  });
});

describe("when a receipt can't be saved", () => {
  test("a call that would have been allowed is not sent", async () => {
    const t = setup();
    await t.proxy.callTool("fetchLabs", LABS);
    appendFileSync(t.path, "{}\n");
    const { value, notes } = await quietly(() => t.proxy.callTool("submitOrder", FINE_ORDER));
    expect(value).toEqual({
      blocked: true,
      statusCode: 503,
      error: "RECEIPT_NOT_SAVED",
      receiptError: "RECEIPT_NOT_SAVED",
    });
    expect(notes).toContain("changed by something other than this proxy");
    expect(t.sent()).toBe(1);
  });

  test("a deleted file stops the next call too", async () => {
    const t = setup();
    await t.proxy.callTool("fetchLabs", LABS);
    rmSync(t.path);
    const { value } = await quietly(() => t.proxy.callTool("fetchLabs", LABS));
    expect(value.error).toBe("RECEIPT_NOT_SAVED");
    expect(t.sent()).toBe(1);
  });

  test("a blocked call stays blocked and says the receipt is missing", async () => {
    const t = setup();
    await t.proxy.callTool("fetchLabs", LABS);
    rmSync(t.path);
    const { value } = await quietly(() => t.proxy.callTool("submitOrder", HELD_ORDER));
    expect(value).toMatchObject({
      blocked: true,
      error: "PHARMACY_HOLD_ACTIVE",
      receiptError: "RECEIPT_NOT_SAVED",
    });
    expect(value.receiptIds).toBeUndefined();
  });

  test("an order the chart already took is still reported, and the gap shows", async () => {
    const t = setup();
    let full = false;
    const log = openProxyReceiptLog({ path: t.path, privateKeyPem: t.key.privateKeyPem });
    const proxy = createFhirMcpProxy({
      baseUrl: "https://fhir.example.test/r4",
      getState: () => state(),
      fetchImpl: (async () => {
        full = true;
        return Response.json({ id: "sr-1" }, { status: 201 });
      }) as unknown as typeof fetch,
      receipts: {
        kid: log.kid,
        append(entry) {
          if (full) throw new Error("disk full");
          return log.append(entry);
        },
      },
    });
    const { value } = await quietly(() => proxy.callTool("submitOrder", FINE_ORDER));
    expect(value).toMatchObject({
      blocked: false,
      statusCode: 201,
      resource: { id: "sr-1" },
      receiptError: "RECEIPT_NOT_SAVED",
    });
    expect(value.receiptIds).toHaveLength(1);
    const check = t.verify();
    expect(check.valid).toBe(true);
    expect(check.warnings.join()).toContain("forwarded and has no outcome recorded");
  });
});

describe("checking a receipt file", () => {
  async function sample() {
    const t = setup();
    await t.proxy.callTool("submitOrder", HELD_ORDER);
    await t.proxy.callTool("fetchLabs", LABS);
    await t.proxy.callTool("submitOrder", HELD_ORDER);
    return t;
  }
  const valid = (text: string, kid: string) =>
    verifyProxyReceiptLog(text, { trustedKids: [kid] }).valid;

  test("changing any value in any receipt makes it fail", async () => {
    const t = await sample();
    const lines = t.text().trimEnd().split("\n");
    let tried = 0;
    const walk = (node: Record<string, unknown>, attempt: () => void) => {
      for (const key of Object.keys(node)) {
        const before = node[key];
        if (before !== null && typeof before === "object") {
          walk(before as Record<string, unknown>, attempt);
          continue;
        }
        node[key] = typeof before === "number" ? before + 1 : `${before ?? ""}x`;
        attempt();
        node[key] = before;
      }
    };
    lines.forEach((line, index) => {
      const receipt = JSON.parse(line) as Record<string, unknown>;
      walk(receipt, () => {
        const changed = lines.with(index, JSON.stringify(receipt)).join("\n") + "\n";
        expect(valid(changed, t.key.kid)).toBe(false);
        tried += 1;
      });
    });
    expect(tried).toBeGreaterThan(70);
    expect(valid(t.text(), t.key.kid)).toBe(true);
  });

  test("a believable edit fails: deny to allow, an added field, a repeated key", async () => {
    const t = await sample();
    const text = t.text();
    for (const changed of [
      text.replace('"decision":"deny"', '"decision":"allow"'),
      text.replace('"kind":"decision"', '"kind":"decision","note":"approved by pharmacy"'),
      text.replace('"decision":"deny"', '"decision":"allow","decision":"deny"'),
    ]) {
      expect(changed).not.toBe(text);
      expect(valid(changed, t.key.kid)).toBe(false);
    }
  });

  test("removing, reordering or repeating a receipt fails", async () => {
    const t = await sample();
    const lines = t.text().trimEnd().split("\n");
    const join = (kept: string[]) => `${kept.join("\n")}\n`;
    expect(valid(join(lines.slice(1)), t.key.kid)).toBe(false);
    expect(valid(join(lines.toSpliced(1, 1)), t.key.kid)).toBe(false);
    expect(valid(join([lines[1]!, lines[0]!, ...lines.slice(2)]), t.key.kid)).toBe(false);
    expect(valid(join([lines[0]!, ...lines]), t.key.kid)).toBe(false);
    expect(valid("", t.key.kid)).toBe(false);
  });

  // The limit docs/fhir-mcp-proxy.md describes. If this starts to fail, fix the doc.
  test("cutting receipts off the end is not noticed, but the last id changes", async () => {
    const t = await sample();
    const full = t.verify();
    const cut = verifyProxyReceiptLog(
      `${t.text().trimEnd().split("\n").slice(0, 3).join("\n")}\n`,
      { trustedKids: [t.key.kid] },
    );
    expect(cut.valid).toBe(true);
    expect(cut.lastReceiptId).not.toBe(full.lastReceiptId);
  });

  test("a file signed with someone else's key fails only against a trusted key", async () => {
    const theirs = await sample();
    const mine = generateReceiptKeyPair();
    expect(valid(theirs.text(), mine.kid)).toBe(false);
    const unchecked = verifyProxyReceiptLog(theirs.text());
    expect(unchecked.valid).toBe(true);
    expect(unchecked.warnings.join()).toContain("--trusted-kid");
  });
});

describe("opening a receipt file", () => {
  test("a restarted proxy carries on the same chain, with a new key too", async () => {
    const t = setup();
    await t.proxy.callTool("submitOrder", HELD_ORDER);
    const next = generateReceiptKeyPair();
    const again = createFhirMcpProxy({
      baseUrl: "https://fhir.example.test/r4",
      getState: () => state(),
      receipts: openProxyReceiptLog({ path: t.path, privateKeyPem: next.privateKeyPem }),
    });
    await again.callTool("submitOrder", HELD_ORDER);
    expect(t.receipts().map((r) => r.sequence)).toEqual([1, 2]);
    expect(
      verifyProxyReceiptLog(t.text(), { trustedKids: [t.key.kid, next.kid] }).valid,
    ).toBe(true);
  });

  test("a file that doesn't verify is refused and left as it was", async () => {
    const t = setup();
    await t.proxy.callTool("submitOrder", HELD_ORDER);
    const cutOff = t.text().slice(0, -20);
    writeFileSync(t.path, cutOff);
    expect(() =>
      openProxyReceiptLog({ path: t.path, privateKeyPem: t.key.privateKeyPem }),
    ).toThrow("use a new file");
    expect(t.text()).toBe(cutOff);
  });

  test("a new file is readable only by its owner", () => {
    const t = setup();
    if (process.platform !== "win32") expect(statSync(t.path).mode & 0o777).toBe(0o600);
  });
});

describe("fhir-mcp and verify on the command line", () => {
  function cli(args: string[], stdin = "") {
    const run = Bun.spawnSync([process.execPath, "run", "src/cli/index.ts", ...args], {
      cwd: ROOT,
      stdin: Buffer.from(stdin),
      stdout: "pipe",
      stderr: "pipe",
    });
    return {
      code: run.exitCode,
      stdout: run.stdout.toString(),
      stderr: run.stderr.toString(),
    };
  }

  function files() {
    const dir = mkdtempSync(join(tmpdir(), "tear-health-cli-"));
    const key = generateReceiptKeyPair();
    const keyFile = join(dir, "key.pem");
    const stateFile = join(dir, "state.json");
    writeFileSync(keyFile, key.privateKeyPem);
    writeFileSync(stateFile, JSON.stringify(state()));
    const base = ["fhir-mcp", "--base-url", "http://127.0.0.1:1", "--state-file", stateFile];
    return { key, keyFile, base, receipts: join(dir, "receipts.jsonl") };
  }

  const call = `${JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: { name: "submitOrder", arguments: HELD_ORDER },
  })}\n`;

  test("the proxy signs, and verify checks the file and rejects an edit", () => {
    const f = files();
    const run = cli([...f.base, "--sign-key", f.keyFile, "--receipts", f.receipts], call);
    expect(run.code).toBe(0);
    expect(run.stdout.trimEnd().split("\n")).toHaveLength(1);
    expect(JSON.parse(run.stdout).id).toBe(1);
    expect(run.stderr).toContain(f.key.kid);

    const verify = ["verify", "--receipt", f.receipts, "--trusted-kid"];
    const good = cli([...verify, f.key.kid]);
    expect(good.stdout).toContain("proxy receipts: 1 (calls: 1 blocked, 0 forwarded, 0 of those withheld)");
    expect(good.code).toBe(0);
    expect(cli([...verify, "ed25519:0000000000000000"]).code).toBe(1);

    const text = readFileSync(f.receipts, "utf8");
    writeFileSync(f.receipts, text.replace('"action":"block"', '"action":"forward"'));
    const bad = cli([...verify, f.key.kid]);
    expect(bad.code).toBe(1);
    expect(bad.stdout).toContain("line 1: sealSha256 does not match the content");
  });

  test("one flag without the other is refused", () => {
    const f = files();
    for (const flags of [
      ["--sign-key", f.keyFile],
      ["--receipts", f.receipts],
      ["--receipts", f.receipts, "--sign-key"],
    ]) {
      const run = cli([...f.base, ...flags], call);
      expect(run.code).toBe(2);
      expect(run.stderr).toContain("pass both");
      expect(run.stdout).toBe("");
    }
    expect(existsSync(f.receipts)).toBe(false);
  });

  test("with neither flag the proxy works as before and says it keeps no record", () => {
    const f = files();
    const run = cli(f.base, call);
    expect(run.code).toBe(0);
    expect(run.stdout).toContain("PHARMACY_HOLD_ACTIVE");
    expect(run.stdout).not.toContain("receiptIds");
    expect(run.stderr).toContain("keeps no record");
  });
});
