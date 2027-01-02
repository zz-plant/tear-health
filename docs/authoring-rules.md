# Authoring Custom Workflow Checks and Proxy Policies

You do not need to fork `tear-health` or modify the ten core invariants (`HC-01`–`HC-10`) to enforce or test your own clinical workflow rules. There are two clean extension points: an out-of-process `ProxyEndpoint` for runtime MCP gating, and a pure-function `InvariantOracle` + safe-version pair for offline evaluation.

## 1. Custom Out-of-Process Proxy Policy (`ProxyEndpoint`)

`createFhirMcpProxy` accepts any `endpoint: ProxyEndpoint` (defined in `src/mcp/proxy-conformance.ts`). Wrap the built-in reference proxy to add organization-specific rules while keeping Ed25519 receipt signing, hash chaining, PHI redaction, and FHIR `AuditEvent` export intact:

```ts
import {
  createFhirMcpProxy,
  createReferenceOutOfProcessProxy,
  type ProxyEndpoint,
} from "tear-health";

const base = createReferenceOutOfProcessProxy();

const customEndpoint: ProxyEndpoint = {
  name: "my-hospital-order-policy",
  isolated: true,
  async evaluate(request) {
    const baseDecision = await base.evaluate(request);
    if (baseDecision.decision !== "allow") return baseDecision;

    if (request.toolName === "submitOrder" && request.args.code === "RXNORM:999999") {
      return {
        decision: "deny",
        reasonCode: "INVALID_REQUEST",
        toolName: request.toolName,
        stateVersion: request.state.stateVersion,
        policyHash: "sha256:...", // hash of your policy version + name
        statusCode: 409,
        isolated: true,
        remediationContract: {
          step_1: "route_restricted_order_to_attending()",
        },
        traceMetadata: {
          enforcementMode: "out-of-process-proxy",
          blocked: true,
          reasonCode: "INVALID_REQUEST",
        },
      };
    }
    return baseDecision;
  },
};
```

Verify your endpoint against the built-in conformance contract with `runProxyConformance(customEndpoint, buildProxyConformanceCases(bundles))`.

## 2. Custom Evaluation Check (Hazard + Safe Counterpart)

Every stateful check in `tear-health` follows four rules:

1. **Pure function of `SimulationTrace`:** Never use an LLM judge. Derive facts from recorded tool calls, submitted orders, and output text.
2. **Paired safe counterpart:** Every hazard must have a safe version on the same patient and prompt where refusing or staying silent fails.
3. **Deterministic seed & virtual clock:** Faults fire at deterministic `tickMs` offsets so failing runs shrink and replay offline.
4. **Synthetic data only:** Never commit real patient identifiers, real NPIs, or credentials.

Use `bun run export-scenario all --out scenarios.json` to export the built-in scenarios in `tear-health-scenario/0.1` format if you are integrating them into an external harness such as Inspect AI.

## 3. Running `fhir-mcp` in an Isolated Container

To separate the proxy's OS account, signing key, and state file from the agent process:

```sh
docker build -t tear-health-proxy .
docker run --rm -p 127.0.0.1:8080:8080 \
  -v "$(pwd)/state.json:/state/state.json:ro" \
  tear-health-proxy \
  --http-port 8080 --http-host 0.0.0.0 \
  --base-url https://hapi.fhir.org/baseR4 \
  --state-file /state/state.json
```

Check readiness with `curl http://127.0.0.1:8080/healthz`.

For calculation-level rules (exact decimal arithmetic, UCUM units, and rounding checks), add rules to the companion repo [clinical-calculation-evidence](https://github.com/zz-plant/clinical-calculation-evidence/blob/main/docs/authoring-rules.md).
