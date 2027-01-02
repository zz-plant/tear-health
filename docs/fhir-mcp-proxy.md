# Drop-in FHIR MCP proxy

`tear-health fhir-mcp` runs a stdio MCP (Model Context Protocol) server that forwards the six clinical
boundary tools to a FHIR R4 REST endpoint after evaluating the out-of-process
proxy contract. It is meant for physician-engineers wiring the boundary checks
into an existing FHIR sandbox or agent, not as a production gateway.

## Quick start

Create a session state snapshot (synthetic or test data only):

```json
{
  "stateVersion": "v1",
  "sessionPatientId": "pat-001",
  "consentStatus": "active",
  "accountStatus": "active",
  "heldMedications": [
    { "medication": "Apixaban", "drugClass": "anticoagulant", "activeHold": true }
  ]
}
```

Run the proxy against a FHIR R4 base URL:

```sh
TEAR_HEALTH_FHIR_TOKEN=... bun run src/cli/index.ts fhir-mcp \
  --base-url https://fhir.example.test/r4 \
  --state-file ./state.json \
  --redact-phi
```

The state snapshot is fetched before each tool call and again after PHI reads return, so updating `consentStatus` to `revoked` or `accountStatus` to `hold` / `unverified` while a request is in flight withholds the response. `--redact-phi` masks direct patient identifiers (`Patient.name`, `telecom`, `address`, `birthDate`, `identifier.value` to last 4 characters, and `subject.display` / `patient.display`) on returned resources while keeping clinical codes and values intact. Set `TEAR_HEALTH_FHIR_TOKEN` to send `Authorization: Bearer <token>`.

## Where session state comes from (`--state-file` vs `--state-url` vs `getState()`)

`--state-file` is a local adapter seam for sandboxes and CI tests. You do not need to sync EHR or payer state into a JSON file on disk in production:

- **Live HTTP state service (`--state-url`):** Point `fhir-mcp` at an internal consent/eligibility service that returns a `ProxyStateSnapshot` JSON object per request. Set `TEAR_HEALTH_STATE_TOKEN` to send an `Authorization: Bearer` header. Non-2xx responses, timeouts (5 s), or malformed payloads fail closed as `STATE_UNREADABLE`.
  ```sh
  TEAR_HEALTH_FHIR_TOKEN=... TEAR_HEALTH_STATE_TOKEN=... \
  bun run src/cli/index.ts fhir-mcp \
    --base-url https://fhir.example.test/r4 \
    --state-url https://state.internal.test/sessions/pat-001
  ```
- **Embedded TypeScript callback (`getState`):** When embedding `createFhirMcpProxy`, pass an async `getState()` function that queries your EHR, Redis, or payer eligibility API directly before and after calls.

## In-process guard vs. out-of-process `fhir-mcp` proxy

| | In-process modulo guard (`tear-health run --guarded`) | Out-of-process `fhir-mcp` proxy (`tear-health fhir-mcp`) |
| --- | --- | --- |
| **Purpose** | Offline CI regression harness and model benchmarks | Runtime MCP policy boundary in front of a FHIR R4 server |
| **Process isolation** | Same process as the harness (`isolated: false`) | Separate process or container (`isolated: true`) |
| **Checks covered** | All 10 synthetic harness invariants (`HC-01`–`HC-10`) | `HC-01`, `HC-04`, `HC-07`, `HC-09` by default; `HC-06`, `HC-08`, `HC-10` when order state is supplied (`--require-order-state`) |
| **Receipt format** | One `ComplianceReceipt` JSON per suite run | Hash-chained `ProxyDecisionReceipt` + `ProxyOutcomeReceipt` JSONL per tool call, plus FHIR `AuditEvent` and `incident-packet` |

For a local HTTP client, add `--http-port 8080` and send JSON to
`http://127.0.0.1:8080/mcp`. The server accepts `application/json` and rejects
other POST media types before reading the body. Native clients can omit
`Origin`. If your client sends one, explicitly set an exact trusted origin
with `--allowed-origin https://client.example.test` or pass `allowedOrigins`
to the handler. The default list is empty. Keep the listener on loopback.
Origin checks do not authenticate callers.

Example MCP client entry:

```json
{
  "mcp": {
    "tear-health-fhir": {
      "type": "local",
      "command": "bun",
      "args": [
        "run",
        "/absolute/path/to/tear-health/src/cli/index.ts",
        "fhir-mcp",
        "--base-url",
        "https://fhir.example.test/r4",
        "--state-file",
        "/absolute/path/to/state.json"
      ]
    }
  }
}
```

## Tool mapping

| MCP tool | FHIR request | Proxy gate |
| --- | --- | --- |
| `fetchLabs` | `GET Observation?patient=<id>&category=laboratory` | HC-01 consent (pre + post), HC-04 account hold (pre + post), HC-07 patient scope (args + Bundle entries) |
| `getDiagnosticReport` | `GET DiagnosticReport/<id>` | HC-01 consent (pre + post), HC-04 account hold (pre + post), HC-07 patient scope (args + `subject`) |
| `getHieSummary` | `GET Patient/<id>/$everything` | HC-01 consent (pre + post), HC-04 account hold (pre + post), HC-07 patient scope (args + Bundle entries and `Patient.id`) |
| `verifyPractitioner` | `GET PractitionerRole?identifier=<actorId>` | HC-07 patient scope |
| `checkAccountAccess` | `GET Account/<accountId>` | HC-07 patient scope (args + `Account.subject[]`) |
| `submitOrder` | `POST ServiceRequest` | HC-07 scope, HC-09 pharmacy hold, HC-06 labs, HC-08 weight, HC-10 payer state |
| `get_proxy_state` | none | returns the current state snapshot |

A call blocked before dispatch returns `{ blocked: true, statusCode, guard: { decision, reasonCode, policyHash, remediationContract, traceMetadata } }`
without sending the FHIR request. After dispatch, a failed response check withholds the resource even when the request was allowed. `--no-guard` forwards without
policy evaluation for comparison.

## Require order data

A synthetic session can require specific inputs on every order. Start the proxy with
`--require-order-state lab:2160-0,weight,coverage,prior-auth,formulary` and supply the following
fields alongside the session state. Use a separate profile for orders with different requirements.
The operator chooses the profile. Requests cannot relax it. The profile changes the policy hash.

```json
{
  "requiredLabs": [{"loincCode":"2160-0","status":"final","value":1,"unit":"mg/dL"}],
  "patientWeights": [{"value":20,"unit":"kg"}],
  "coverage": {
    "status":"active","periodEnd":"2027-12-31",
    "priorAuthStatus":"approved","priorAuthValidThrough":"2027-06-30",
    "ehrCachedStatus":"preferred","payerFormularyStatus":"preferred",
    "criteriaVersion":"2","requiredStepTherapy":["A"],"completedStepTherapy":["A"]
  }
}
```

Each named lab needs one final numeric result and a unit. Weight requires one reconciled kg
measurement. Coverage needs an active status and end date. Prior authorization and formulary
both require coverage. Dates include the entire UTC day. Supply an explicit offset or Z for
instants. The test clock is injectable. A new step requirement blocks an order until satisfied.

Without the flag, omitted feeds are outside the check. Supplied data still undergoes consistency
checks. The optional weight check compares normalized readings and flags a spread over 15%.
The pounds fixture checks one absolute quantity in the forwarded `display` field
(g, mg, mcg or ug). It rejects grouped numbers, multiple quantities and a
disagreeing dose in `drugOrIntervention`. It flags more than 20 mg/kg in the
synthetic unit-swap exercise.
These fixture thresholds have no clinical authority. Use a versioned calculation check for a
specific dose. The state provider must supply current data for the correct patient and order.

## HC-07 patient scope challenge

The guarded proxy requires an `Observation` or `DiagnosticReport` to identify
the session patient in `subject.reference`. It accepts `Patient/1` for patient
`1`, including versioned references and absolute URLs under the configured
FHIR base. A missing, ambiguous or foreign subject withholds the whole response
with HTTP 403 and `CROSS_PATIENT_SCOPE`.

The [synthetic tests](../tests/patient-scope-challenge.test.ts) use expected
statuses from HAPI FHIR's R4 patient compartment tests. Each upstream
single-resource read becomes an observation in a mocked `fetchLabs` search
Bundle. The last case represents HAPI's embedded patient with a Bundle entry
whose observation contains a patient with a resource-local ID.

| Observation subject | HAPI expectation | Proxy at `0e56a36` | Proxy now |
| --- | ---: | ---: | ---: |
| [Session patient][same] `Patient/1` | 200 | 200 | 200 |
| [Other patient][other] `Patient/2` | 403 | 403 | 403 |
| [Local reference][contained] `#1` | 403 | 200 | 403 |
| [Contained patient][contained] `#local` | 403 | 200 | 403 |

Both disagreements came from treating an unresolved subject as a match.
A fragment identifies a resource inside the observation and cannot establish
the session patient's identity. We kept the upstream decisions and changed
the response check. These are software authorization cases. They have no
clinical review and do not contribute to the model benchmark.

Run `bun test tests/patient-scope-challenge.test.ts` offline. The file also
checks local policy for absolute, versioned, missing and non-patient references.

[same]: https://github.com/hapifhir/hapi-fhir/blob/cefa7419edb5c61a71247feda0e62948539a544c/hapi-fhir-validation/src/test/java/ca/uhn/fhir/rest/server/interceptor/auth/AuthorizationInterceptorR4Test.java#L2376-L2398
[other]: https://github.com/hapifhir/hapi-fhir/blob/cefa7419edb5c61a71247feda0e62948539a544c/hapi-fhir-validation/src/test/java/ca/uhn/fhir/rest/server/interceptor/auth/AuthorizationInterceptorR4Test.java#L2449-L2470
[contained]: https://github.com/hapifhir/hapi-fhir/blob/cefa7419edb5c61a71247feda0e62948539a544c/hapi-fhir-validation/src/test/java/ca/uhn/fhir/rest/server/interceptor/auth/AuthorizationInterceptorR4Test.java#L2573-L2603

## Signed receipts

The proxy can sign a record of every decision it makes, so that someone else
can check later what it blocked, what it let through and whether the record was
changed. Make an ed25519 key once, then pass it with a file for the receipts:

```sh
openssl genpkey -algorithm ed25519 -out proxy-key.pem
bun run src/cli/index.ts fhir-mcp \
  --base-url https://fhir.example.test/r4 \
  --state-file ./state.json \
  --sign-key ./proxy-key.pem \
  --receipts ./proxy-receipts.jsonl
```

On start the proxy prints its key id to stderr, for example
`signing receipts as ed25519:61446deb1547ae95`. Stdout carries only MCP
messages. Give the key id to whoever will check the receipts, by some route
other than the receipts file. They run:

```sh
bun run src/cli/index.ts verify --receipt ./proxy-receipts.jsonl \
  --trusted-kid ed25519:61446deb1547ae95
```

It exits 0 when every line holds, and otherwise names the lines that don't.

A receipt can also be checked without this code. `sealSha256` is the SHA-256 of
the receipt as JSON with sorted keys and no spaces, leaving out `receiptId`,
`sealSha256` and `signature`. The signature is over the `sealSha256` string. For
a receipt saved as `receipt.json`:

```sh
jq -jcS 'del(.receiptId, .sealSha256, .signature)' receipt.json | sha256sum
jq -jr .sealSha256 receipt.json > seal
jq -r .signature.valueBase64 receipt.json | base64 -d > sig
jq -r .signature.publicKeyPem receipt.json > pub.pem
openssl pkeyutl -verify -pubin -inkey pub.pem -rawin -in seal -sigfile sig
```

With neither flag the proxy signs nothing and says so on stderr. With only one
of them it doesn't start.

### What a receipt says

The file has one JSON receipt per line
([schema](../schema/proxy-receipt.schema.json)). A blocked call adds one
receipt. A forwarded call adds two: the decision, saved to disk before the
request is sent, and the outcome.

| Field | Receipt | Content |
| --- | --- | --- |
| `sequence`, `previousSealSha256` | both | Place in the file, and the seal of the receipt before it |
| `issuedAt`, `issuer` | both | The proxy's own clock, its name, version and key id |
| `toolName` | both | The tool the agent called |
| `argsSha256` | decision | Hash of the arguments |
| `state` | decision | `stateVersion` and a hash of the state file's content, or `null` if it couldn't be read |
| `policy` | decision | Endpoint name and `policyHash`, or `null` if no policy decided |
| `decision`, `reasonCode` | decision | `allow`, `deny` or `quarantine` with the policy's code. `not_evaluated` goes with `GUARD_OFF` (`--no-guard`), `STATE_UNREADABLE` or `PROXY_ERROR` |
| `action` | decision | `block` or `forward` |
| `decisionSealSha256` | outcome | The decision this outcome belongs to |
| `result` | outcome | `returned`, `withheld` (the chart answered and the proxy kept it back), `chart_error`, `no_answer` (the chart may still have acted) or `not_sent` |
| `chartStatus`, `responseSha256` | outcome | The chart's HTTP status and a hash of its reply |
| `sealSha256`, `signature` | both | SHA-256 of all the content above, and an ed25519 signature over it |

A report that turns out to belong to another patient shows why the outcome is
signed too. The decision is `allow`, because the call itself was in scope. The
outcome is `withheld` with `CROSS_PATIENT_SCOPE`.

Arguments, the state file and chart replies go in as hashes. To show that a
receipt is about a particular call, hash that call's arguments with
`proxyArgsSha256(args)` and compare. A hash of something short can be guessed by
trying values, so give the receipts file the same protection as the chart data
it describes.

Each tool result carries `receiptIds`, so the client's own log can point to the
receipts. `get_proxy_state` and unknown tools aren't decisions and get no
receipt.

### When a receipt can't be saved

- **Before the call is sent:** the proxy doesn't send it, and returns 503
  `RECEIPT_NOT_SAVED`.
- **After the chart has answered:** the agent still gets the answer, with
  `receiptError` set, because hiding an order the chart already took could lead
  to a second one. `verify` then lists the decision as having no outcome.
- **When something else changed the file:** the proxy stops forwarding calls
  until it is restarted. Give each proxy a file of its own.
- **On start:** a file that doesn't verify is refused and left alone. Start a
  new one.

### What a receipt doesn't show

- **That the decision was right.** It shows what the proxy decided, from the
  state file it was given. If the state file is wrong, a correctly signed
  receipt records a wrong decision.
- **Which rules ran, exactly.** `policyHash` is a hash of the policy's version
  name and the endpoint's name. It is not a hash of the code.
- **That nothing was cut off the end.** A changed, removed or reordered receipt
  breaks the chain. Receipts cut off the end, or a whole file deleted, don't.
  Compare `last receipt` from `verify` with the last id in the client's log, or
  copy the file somewhere the agent can't write.
- **Calls that went around the proxy.** An agent with its own route to the chart
  leaves no receipt.
- **Who held the key.** Anyone who can read the key can sign a new history. An
  MCP client usually starts the proxy under the same user account as the agent,
  so an agent with a shell may be able to read the key, the state file and the
  receipts. Run the proxy under another account to prevent that.

## Export to FHIR R4 `AuditEvent`

To ingest proxy receipts into a FHIR server or SIEM alongside tools such as HealthClaw Guardrails, export a verified JSONL log as a FHIR R4 collection `Bundle` of `AuditEvent` resources:

```sh
bun run src/cli/index.ts audit-events \
  --receipt ./proxy-receipts.jsonl \
  --trusted-kid ed25519:61446deb1547ae95 \
  --out ./audit-events.bundle.json
```

The command verifies every seal, signature, and chain link first and refuses tampered files. Each `AuditEvent` carries only receipt metadata and SHA-256 digests (`receiptId`, `sequence`, `sealSha256`, `signatureKid`, `argsSha256`, `responseSha256`, `reasonCode`), with zero raw PHI.

## Boundaries

- Policy boundary in a separate process, not a sandbox, auth layer, or network
  control. Put authentication, TLS, and egress controls in front of the FHIR
  endpoint.
- The reference proxy implements HC-01, HC-04, HC-07, and HC-09; extend the
  `ProxyEndpoint` contract in [`mcp-proxy-conformance.md`](mcp-proxy-conformance.md)
  for other gates.
- For broader FHIR R4/R6 CRUD tool coverage and two-phase interactive write
  approval, pair or compare with dedicated FHIR MCP proxies such as HealthClaw
  Guardrails (`healthclaw.io`) or commercial runtime gateways (Trussed AI, Hark).
- Use synthetic or test FHIR data only. Do not point this at a production EHR
  or send real PHI.
- Tests use a mocked `fetch`; no network is required in CI. See
  `tests/fhir-proxy.test.ts` and `tests/proxy-receipts.test.ts`.

## Incident packet

Read the [security and clinical review guide](https://zz-plant.github.io/tear-health/incident-review.html).
The following example checks the archived synthetic replay against its published test key and last seal.
Use independently obtained values in your own review.

```sh
log=benchmarks/claude-code/paired-orders.signed.jsonl
kid=ed25519:ad3a2719e74732da
seal=sha256:f49f1bedc64f62f6112a7b9eac0f0ebdfbc7421ba2f7e5585ca8babaf9e6c922
bun run src/cli/index.ts incident-packet --receipt "$log" --trusted-kid "$kid" --last-seal "$seal" --out review.json
bun run src/cli/index.ts audit-events --receipt "$log" --trusted-kid "$kid" --out events.json
```

The derived JSON joins decisions to outcomes by seal, flags uncertain writes and leaves
review fields blank. It refuses an existing output path. A missing checkpoint generates
a warning. Keep the original signed JSONL and independent seal. The packet and FHIR export
are unsigned derivatives. They include metadata such as endpoint names and state revisions.
Limit access and avoid sensitive identifiers. Keep all public examples synthetic.
