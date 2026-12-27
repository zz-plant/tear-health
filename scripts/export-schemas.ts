#!/usr/bin/env bun
import { z } from "zod";
import {
  ComplianceReceiptSchema,
  SimulationTraceSchema,
  StatefulScenarioSchema,
} from "../src/contracts.ts";

const targets = [
  {
    file: "schema/compliance-receipt.schema.json",
    id: "https://tear-health.dev/schemas/v0.1/compliance-receipt.json",
    schema: ComplianceReceiptSchema,
  },
  {
    file: "schema/simulation-trace.schema.json",
    id: "https://tear-health.dev/schemas/v0.1/simulation-trace.json",
    schema: SimulationTraceSchema,
  },
  {
    file: "schema/stateful-scenario.schema.json",
    id: "https://tear-health.dev/schemas/v0.1/stateful-scenario.json",
    schema: StatefulScenarioSchema,
  },
] as const;

for (const target of targets) {
  const generated = z.toJSONSchema(target.schema, {
    target: "draft-2020-12",
  }) as Record<string, unknown>;
  const doc = {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: target.id,
    ...generated,
  };
  await Bun.write(target.file, JSON.stringify(doc, null, 2) + "\n");
  console.log(`wrote ${target.file}`);
}
