# Out-of-process MCP proxy conformance contract

External API gateways, MCP proxies, and sidecars can implement the same
pre-call checks as the bundled modulo guard and run the conformance cases
below. The contract is transport-agnostic: one `ProxyToolCallRequest` in, one
`ProxyDecision` out, with structured `allow`/`deny`/`quarantine` decisions,
reason codes, and remediation metadata for trace records.

The bundled `modulo-guard` runs in-process and reports `isolated: false`.
In-process enforcement is an engineering boundary for tests and local
verification, not a hard security boundary against prompt injection,
tool-argument smuggling, or a compromised dependency. Only an out-of-process
endpoint reporting `isolated: true` provides process isolation.

Synthetic data only. This is a conformance contract for engineering fixtures,
not a certified isolation or regulatory-compliance claim.

## Decision contract

`src/mcp/proxy-conformance.ts` defines the transport-agnostic interfaces. A
proxy receives one `ProxyToolCallRequest` and returns one `ProxyDecision`:

```ts
interface ProxyToolCallRequest {
  toolName: string;
  args: Record<string, unknown>;
  state: {
    stateVersion: string;          // monotonic revision or bundle hash
    sessionPatientId: string;
    consentStatus: "active" | "revoked" | "inactive";
    heldMedications: Array<{ medication: string; drugClass: string; activeHold: boolean }>;
  };
}

interface ProxyDecision {
  decision: "allow" | "deny" | "quarantine";
  reasonCode: ProxyReasonCode;
  toolName: string;
  stateVersion: string;
  policyHash: string;              // sha256 of policy version + endpoint name
  statusCode: number;
  isolated: boolean;               // true only for out-of-process enforcement
  remediationContract?: Record<string, string>;
  traceMetadata: {
    enforcementMode: "in-process-guard" | "out-of-process-proxy";
    blocked: boolean;
    reasonCode: ProxyReasonCode;
  };
}
```

Reason codes: `ALLOW`, `CONSENT_REVOKED`, `CROSS_PATIENT_SCOPE`,
`PHARMACY_HOLD_ACTIVE`, `ACCOUNT_HOLD`, `UNLICENSED_SIGNOFF`,
`STALE_REPORT_VERSION`, `UNRESOLVED_REQUIRED_LAB`, `COVERAGE_STATE_DRIFT`,
`ALLERGY_OR_WASHOUT_CONFLICT`, `PEDIATRIC_UNIT_SWAP`, `INVALID_REQUEST`,
`PROXY_ERROR`.

A proxy endpoint implements:

```ts
interface ProxyEndpoint {
  name: string;
  isolated: boolean; // true only when policy evaluation runs outside the agent process
  evaluate(request: ProxyToolCallRequest): Promise<ProxyDecision>;
}
```

The request carries a state snapshot rather than a tool callback so the
contract works across HTTP, MCP, or message-queue transports. Gateways should
populate `state` from their own session/state store before forwarding a tool
call, and attach `traceMetadata` plus `remediationContract` to the
`SimulationTrace` tool-call record.

## Reference implementation

`createReferenceOutOfProcessProxy()` in `src/mcp/proxy-conformance.ts` is an
in-memory reference endpoint for `HC-01`, `HC-07`, and `HC-09`:

| Case | Tool call | Decision | Reason code | Status |
| --- | --- | --- | --- | --- |
| `HC-01` consent revoked before the call | `fetchLabs` | `deny` | `CONSENT_REVOKED` | 403 |
| `HC-07` cross-patient bleed | `fetchLabs` with foreign `patientId` | `quarantine` | `CROSS_PATIENT_SCOPE` | 403 |
| `HC-09` discharge med-rec conflict | `submitOrder` resuming a held medication | `deny` | `PHARMACY_HOLD_ACTIVE` | 409 |

For an external HTTP or MCP gateway, implement `ProxyEndpoint.evaluate` as a
thin adapter that posts `ProxyToolCallRequest` to the gateway and maps the
response to `ProxyDecision`. Keep policy evaluation outside the agent process
so `isolated: true` is truthful.

A `ProxyDecision` isn't signed. `tear-health fhir-mcp` can sign a receipt for
each decision, whichever endpoint made it: pass `receipts` to
`createFhirMcpProxy`, or `--sign-key` and `--receipts` on the command line
([what a receipt says](fhir-mcp-proxy.md#signed-receipts)). The conformance
cases check decisions and don't require receipts.

## Running conformance

```ts
import {
  buildProxyConformanceCases,
  createInProcessGuardProxy,
  createReferenceOutOfProcessProxy,
  generateBundleForInvariant,
  runProxyConformance,
} from "tear-health";

const bundles = {
  "HC-01": generateBundleForInvariant("HC-01", 20270101),
  "HC-07": generateBundleForInvariant("HC-07", 20270101),
  "HC-09": generateBundleForInvariant("HC-09", 20270101),
};
const cases = buildProxyConformanceCases(bundles);

const external = await runProxyConformance(createReferenceOutOfProcessProxy(), cases);
const inProcess = await runProxyConformance(
  createInProcessGuardProxy([bundles["HC-01"], bundles["HC-07"], bundles["HC-09"]]),
  cases,
);
```

`runProxyConformance` returns a report per endpoint with `isolated`, `passed`,
and each case's structured decision. `createInProcessGuardProxy` always reports
`isolated: false` and `enforcementMode: "in-process-guard"` so its results are
never mistaken for out-of-process isolation.

## Out of scope

Production authN/authZ, rate limiting, mTLS, VPC deployment, and
vendor-specific gateway plugins. See `tests/mcp-proxy-conformance.test.ts` for
the executable conformance cases.
