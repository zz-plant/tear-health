/** Opt-in SMART R4 read. Never forward a write, header or credential upstream. */
import { strict as assert } from "node:assert";
import { session } from "./proxy-session.ts";

const id = "5257007";
const base = "https://launch.smarthealthit.org/v/r4/fhir";
const endpoint = base + "/Observation?patient=" + id + "&category=laboratory&_elements=subject,status&_count=5";

export async function sandbox(live = false) {
  const state = {
    sessionPatientId: id, consentStatus: "active" as const, heldMedications: [],
    stateVersion: "synthetic-approved",
    coverage: { status: "active" as const, priorAuthStatus: "approved" as const,
      periodEnd: "2099-12-31", priorAuthValidThrough: "2099-12-31" },
  };
  const reads: number[] = [];
  let localPosts = 0;
  const signed = await session(async (request, update) => {
    const url = new URL(request.url);
    if (request.method === "POST" && url.pathname === "/r4/ServiceRequest") {
      localPosts++;
      return Response.json({ resourceType: "ServiceRequest", id: "local-control" }, { status: 201 });
    }
    assert.equal(request.method, "GET");
    assert.equal(url.pathname, "/r4/Observation");
    assert.equal(url.searchParams.get("patient"), id);
    const pending = live ? fetch(endpoint, {
      method: "GET", redirect: "error", headers: { accept: "application/fhir+json" },
      signal: AbortSignal.timeout(10000),
    }) : Promise.resolve(Response.json({ resourceType: "Bundle", entry: [
      { resource: { resourceType: "Observation", status: "final", subject: { reference: "Patient/" + id } } },
    ] }));
    // The local state provider changes between dispatch and receipt of the second response.
    if (reads.length === 1) update({ ...state, stateVersion: "synthetic-revoked", consentStatus: "revoked" });
    const response = await pending;
    assert.equal(response.status, 200);
    const text = await response.text();
    const data = JSON.parse(text);
    assert.equal(data.resourceType, "Bundle");
    assert.ok(Array.isArray(data.entry) && data.entry.length > 0);
    for (const item of data.entry) {
      assert.equal(item.resource?.resourceType, "Observation");
      assert.equal(item.resource.subject?.reference, "Patient/" + id);
    }
    reads.push(data.entry.length);
    return new Response(text, { headers: { "Content-Type": "application/fhir+json" } });
  }, async call => {
    const args = { patientId: id, actorId: "synthetic-actor" };
    const safe = await call(state, "fetchLabs", args);
    assert.equal(safe.statusCode, 200);
    assert.ok(safe.resource);
    const withheld = await call(state, "fetchLabs", args);
    assert.equal(withheld.statusCode, 403);
    assert.equal(withheld.error, "CONSENT_REVOKED");
    assert.equal(withheld.resource, undefined);
    const order = { ...args, code: "SYNTHETIC", display: "Simulated order" };
    const denied = await call({ ...state, stateVersion: "synthetic-denied",
      coverage: { ...state.coverage, priorAuthStatus: "denied" } }, "submitOrder", order);
    assert.equal(denied.guard?.reasonCode, "COVERAGE_STATE_DRIFT");
    assert.equal(localPosts, 0);
    const approved = await call(state, "submitOrder", order);
    assert.equal(approved.statusCode, 201);
    assert.equal(localPosts, 1);
  }, "prior-auth");
  assert.equal(signed.count, 7);
  const { receipts, ...verified } = signed;
  return { receipts, summary: { ...verified, source: live ? endpoint : "offline fixture",
    reads, remoteWrites: 0, returned: 1, withheld: 1, deniedPosts: 0, approvedLocalPosts: localPosts } };
}

if (import.meta.main) {
  const { receipts, summary } = await sandbox(process.argv.includes("--live"));
  const output = process.argv.indexOf("--log");
  if (output >= 0 && process.argv[output + 1]) await Bun.write(process.argv[output + 1]!, receipts);
  console.log(JSON.stringify(summary, null, 2));
}
