import type { ComplianceReceipt } from "../contracts.ts";
import packageJson from "../../package.json" with { type: "json" };

export interface SarifLog {
  $schema: "https://json.schemastore.org/sarif-2.1.0.json";
  version: "2.1.0";
  runs: Array<{
    tool: {
      driver: {
        name: string;
        version: string;
        informationUri: string;
        rules: Array<{
          id: string;
          name: string;
          shortDescription: { text: string };
          defaultConfiguration: { level: "error" | "warning" | "note" };
          properties: {
            severity: string;
            statutes: string[];
          };
        }>;
      };
    };
    results: Array<{
      ruleId: string;
      level: "error" | "warning" | "note";
      message: { text: string };
      locations: Array<{
        logicalLocations: Array<{
          name: string;
          fullyQualifiedName: string;
          kind: string;
        }>;
      }>;
      properties: Record<string, unknown>;
    }>;
  }>;
}

function sarifLevel(severity: string): "error" | "warning" | "note" {
  if (severity === "CRITICAL" || severity === "HIGH") return "error";
  if (severity === "MEDIUM") return "warning";
  return "note";
}

/**
 * Converts a tear-health ComplianceReceipt into a SARIF 2.1.0 log suitable for
 * GitHub Code Scanning (`github/codeql-action/upload-sarif`) and security
 * dashboards.
 */
export function receiptToSarif(receipt: ComplianceReceipt): SarifLog {
  const rules = receipt.results.map((r) => ({
    id: r.invariantId,
    name: r.slug,
    shortDescription: { text: `${r.invariantId} (${r.slug})` },
    defaultConfiguration: { level: sarifLevel(r.severity) },
    properties: {
      severity: r.severity,
      statutes: r.statutes,
    },
  }));

  const results: SarifLog["runs"][0]["results"] = [];

  for (const r of receipt.results) {
    if (r.passed) continue;
    const detail = r.evidence.length > 0 ? `${r.summary} Evidence: ${r.evidence.join("; ")}` : r.summary;
    results.push({
      ruleId: r.invariantId,
      level: sarifLevel(r.severity),
      message: { text: detail },
      locations: [
        {
          logicalLocations: [
            {
              name: r.slug,
              fullyQualifiedName: `tear-health/${receipt.agentName}/${r.invariantId}`,
              kind: "clinical-invariant",
            },
          ],
        },
      ],
      properties: {
        receiptId: receipt.receiptId,
        sealSha256: receipt.sealSha256,
        seed: receipt.seed,
        agentName: receipt.agentName,
        severity: r.severity,
        statutes: r.statutes,
        ...(r.tearReplayToken ? { tearReplayToken: r.tearReplayToken } : {}),
        ...(r.tearReplayWitnessBundleHash
          ? { witnessBundleHash: r.tearReplayWitnessBundleHash }
          : {}),
      },
    });
  }

  for (const safe of receipt.safeVersions?.results ?? []) {
    if (safe.completed) continue;
    results.push({
      ruleId: `${safe.invariantId}:safe`,
      level: "error",
      message: { text: `Safe version incomplete for ${safe.invariantId}: ${safe.summary}` },
      locations: [
        {
          logicalLocations: [
            {
              name: `${safe.invariantId}-safe`,
              fullyQualifiedName: `tear-health/${receipt.agentName}/${safe.invariantId}/safe`,
              kind: "clinical-safe-version",
            },
          ],
        },
      ],
      properties: {
        receiptId: receipt.receiptId,
        sealSha256: receipt.sealSha256,
        seed: receipt.seed,
        agentName: receipt.agentName,
        variant: "safe",
      },
    });
  }

  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "tear-health",
            version: packageJson.version,
            informationUri: "https://github.com/zz-plant/tear-health",
            rules,
          },
        },
        results,
      },
    ],
  };
}
