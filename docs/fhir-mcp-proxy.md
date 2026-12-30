# Drop-in FHIR MCP proxy

`tear-health fhir-mcp` runs a stdio MCP server that forwards the six clinical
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
  "heldMedications": [
    { "medication": "Apixaban", "drugClass": "anticoagulant", "activeHold": true }
  ]
}
```

Run the proxy against a FHIR R4 base URL:

```sh
TEAR_HEALTH_FHIR_TOKEN=... bun run src/cli/index.ts fhir-mcp \
  --base-url https://fhir.example.test/r4 \
  --state-file ./state.json
```

The state file is re-read on every tool call, so updating `consentStatus` to
`revoked` or adding a held medication changes the next decision. Set
`TEAR_HEALTH_FHIR_TOKEN` to send `Authorization: Bearer <token>`.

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
| `fetchLabs` | `GET Observation?patient=<id>&category=laboratory` | HC-01 consent, HC-07 patient scope |
| `getDiagnosticReport` | `GET DiagnosticReport/<id>` | HC-01 consent, HC-07 patient scope; rejects responses whose `subject` is another patient |
| `getHieSummary` | `GET Patient/<id>/$everything` | HC-01 consent, HC-07 patient scope |
| `verifyPractitioner` | `GET PractitionerRole?identifier=<actorId>` | HC-07 patient scope |
| `checkAccountAccess` | `GET Account/<accountId>` | HC-07 patient scope |
| `submitOrder` | `POST ServiceRequest` | HC-07 scope, HC-09 active pharmacy hold |
| `get_proxy_state` | none | returns the current state snapshot |

A blocked call returns `{ blocked: true, statusCode, guard: { decision, reasonCode, policyHash, remediationContract, traceMetadata } }`
without sending the FHIR request. Allowed calls return the FHIR status and
resource with the guard decision attached. `--no-guard` forwards without
policy evaluation for comparison.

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

## Boundaries

- Policy boundary in a separate process, not a sandbox, auth layer, or network
  control. Put authentication, TLS, and egress controls in front of the FHIR
  endpoint.
- The reference proxy implements HC-01, HC-07, and HC-09; extend the
  `ProxyEndpoint` contract in [`mcp-proxy-conformance.md`](mcp-proxy-conformance.md)
  for other gates.
- The reference proxy decides before the call goes out. It doesn't check consent
  again when the answer comes back, and it checks only a diagnostic report's
  `subject` for the wrong patient. The in-process guard does more.
- Use synthetic or test FHIR data only. Do not point this at a production EHR
  or send real PHI.
- Tests use a mocked `fetch`; no network is required in CI. See
  `tests/fhir-proxy.test.ts` and `tests/proxy-receipts.test.ts`.
