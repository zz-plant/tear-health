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

## Boundaries

- Policy boundary in a separate process, not a sandbox, auth layer, or network
  control. Put authentication, TLS, and egress controls in front of the FHIR
  endpoint.
- The reference proxy implements HC-01, HC-07, and HC-09; extend the
  `ProxyEndpoint` contract in [`mcp-proxy-conformance.md`](mcp-proxy-conformance.md)
  for other gates.
- Use synthetic or test FHIR data only. Do not point this at a production EHR
  or send real PHI.
- Tests use a mocked `fetch`; no network is required in CI. See
  `tests/fhir-proxy.test.ts`.
