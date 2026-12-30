import type { ProxyReceipt } from "../contracts.ts";
import { ProxyReceiptSchema } from "../contracts.ts";
import { verifyProxyReceiptLog } from "./proxy-log.ts";

/**
 * Minimal FHIR R4 AuditEvent representation emitted from a signed proxy
 * receipt. Carries only receipt hashes, decisions, and key metadata (zero PHI).
 */
export interface FhirAuditEvent {
  resourceType: "AuditEvent";
  id: string;
  type: {
    system: string;
    code: string;
    display: string;
  };
  subtype: Array<{
    system: string;
    code: string;
    display: string;
  }>;
  action: "C" | "R" | "E";
  recorded: string;
  outcome: "0" | "4" | "8";
  outcomeDesc: string;
  agent: Array<{
    type: { coding: Array<{ system: string; code: string; display: string }> };
    who: { identifier: { system: string; value: string }; display: string };
    requestor: boolean;
  }>;
  source: {
    observer: { display: string };
    type: Array<{ system: string; code: string; display: string }>;
  };
  entity: Array<{
    type: { system: string; code: string; display: string };
    name: string;
    detail: Array<{ type: string; valueString: string }>;
  }>;
}

export interface FhirAuditEventBundle {
  resourceType: "Bundle";
  type: "collection";
  total: number;
  entry: Array<{ resource: FhirAuditEvent }>;
}

function actionForTool(toolName: string): "C" | "R" | "E" {
  if (toolName === "submitOrder") return "C";
  if (
    toolName === "fetchLabs" ||
    toolName === "getDiagnosticReport" ||
    toolName === "getHieSummary" ||
    toolName === "verifyPractitioner" ||
    toolName === "checkAccountAccess"
  ) {
    return "R";
  }
  return "E";
}

function outcomeForReceipt(receipt: ProxyReceipt): { code: "0" | "4" | "8"; desc: string } {
  if (receipt.kind === "decision") {
    if (receipt.action === "forward") {
      return { code: "0", desc: `${receipt.decision}:${receipt.reasonCode}` };
    }
    return { code: "8", desc: `blocked:${receipt.decision}:${receipt.reasonCode}` };
  }
  if (receipt.result === "returned") {
    return { code: "0", desc: `returned:${receipt.chartStatus ?? "unknown"}` };
  }
  if (receipt.result === "chart_error" || receipt.result === "not_sent") {
    return { code: "4", desc: `${receipt.result}:${receipt.chartStatus ?? "none"}` };
  }
  return {
    code: "8",
    desc: `${receipt.result}:${receipt.reasonCode ?? "none"}`,
  };
}

/** Converts a single signed ProxyReceipt into a FHIR R4 AuditEvent resource. */
export function proxyReceiptToFhirAuditEvent(receipt: ProxyReceipt): FhirAuditEvent {
  const outcome = outcomeForReceipt(receipt);
  const details: Array<{ type: string; valueString: string }> = [
    { type: "receiptKind", valueString: receipt.kind },
    { type: "sequence", valueString: String(receipt.sequence) },
    { type: "sealSha256", valueString: receipt.sealSha256 },
    { type: "signatureKid", valueString: receipt.signature.kid },
    { type: "toolName", valueString: receipt.toolName },
  ];
  if (receipt.previousSealSha256) {
    details.push({ type: "previousSealSha256", valueString: receipt.previousSealSha256 });
  }

  if (receipt.kind === "decision") {
    details.push(
      { type: "decision", valueString: receipt.decision },
      { type: "action", valueString: receipt.action },
      { type: "reasonCode", valueString: receipt.reasonCode },
      { type: "argsSha256", valueString: receipt.argsSha256 },
    );
    if (receipt.state) {
      details.push(
        { type: "stateVersion", valueString: receipt.state.stateVersion },
        { type: "stateSha256", valueString: receipt.state.sha256 },
      );
    }
    if (receipt.policy) {
      details.push(
        { type: "policyEndpoint", valueString: receipt.policy.endpoint },
        { type: "policyHash", valueString: receipt.policy.policyHash },
      );
    }
  } else {
    details.push(
      { type: "decisionSealSha256", valueString: receipt.decisionSealSha256 },
      { type: "result", valueString: receipt.result },
    );
    if (receipt.reasonCode) {
      details.push({ type: "reasonCode", valueString: receipt.reasonCode });
    }
    if (receipt.chartStatus !== null) {
      details.push({ type: "chartStatus", valueString: String(receipt.chartStatus) });
    }
    if (receipt.responseSha256) {
      details.push({ type: "responseSha256", valueString: receipt.responseSha256 });
    }
  }

  return {
    resourceType: "AuditEvent",
    id: receipt.receiptId,
    type: {
      system: "http://terminology.hl7.org/CodeSystem/audit-event-type",
      code: "rest",
      display: "RESTful Operation",
    },
    subtype: [
      {
        system: "https://zz-plant.github.io/tear-health/CodeSystem/proxy-receipt",
        code: `${receipt.kind}:${receipt.toolName}`,
        display: `${receipt.kind} for ${receipt.toolName}`,
      },
    ],
    action: actionForTool(receipt.toolName),
    recorded: receipt.issuedAt,
    outcome: outcome.code,
    outcomeDesc: outcome.desc,
    agent: [
      {
        type: {
          coding: [
            {
              system: "http://terminology.hl7.org/CodeSystem/extra-security-role-type",
              code: "authserver",
              display: "Authorization Server",
            },
          ],
        },
        who: {
          identifier: {
            system: "urn:ietf:rfc:8032:ed25519",
            value: receipt.issuer.kid,
          },
          display: `${receipt.issuer.name} ${receipt.issuer.version}`,
        },
        requestor: false,
      },
    ],
    source: {
      observer: { display: `${receipt.issuer.name} ${receipt.issuer.version}` },
      type: [
        {
          system: "http://terminology.hl7.org/CodeSystem/security-source-type",
          code: "6",
          display: "Security Server",
        },
      ],
    },
    entity: [
      {
        type: {
          system: "http://terminology.hl7.org/CodeSystem/audit-entity-type",
          code: "2",
          display: "System Object",
        },
        name: receipt.toolName,
        detail: details,
      },
    ],
  };
}

/**
 * Verifies a proxy receipt JSONL log and converts every receipt into a FHIR R4
 * collection Bundle of AuditEvent resources. Throws when the log fails
 * verification unless `skipVerify` is explicitly set.
 */
export function proxyReceiptsToFhirAuditBundle(
  text: string,
  options: { trustedKids?: string[]; skipVerify?: boolean } = {},
): FhirAuditEventBundle {
  if (!options.skipVerify) {
    const check = verifyProxyReceiptLog(text, {
      ...(options.trustedKids ? { trustedKids: options.trustedKids } : {}),
    });
    if (!check.valid) {
      throw new Error(`proxy receipt log failed verification: ${check.errors[0]}`);
    }
  }
  const lines = text.split("\n").filter((line) => line.trim().length > 0);
  const events = lines.map((line) =>
    proxyReceiptToFhirAuditEvent(ProxyReceiptSchema.parse(JSON.parse(line))),
  );
  return {
    resourceType: "Bundle",
    type: "collection",
    total: events.length,
    entry: events.map((resource) => ({ resource })),
  };
}
