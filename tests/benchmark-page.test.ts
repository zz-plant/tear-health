import { expect, test } from "bun:test";
import { join } from "node:path";
import { GUARD_SCORED, MODEL_SCORED, tallySeeds } from "../src/index.ts";

const file = (path: string) => Bun.file(join(import.meta.dir, "..", path));
const models = {
  "Gemma 4 26B A4B": "google-gemma-4-26b-a4b-it",
  "Llama 4 Scout 17B": "meta-llama-4-scout-17b-16e-instruct",
  "Mistral Small 3.1 24B": "mistralai-mistral-small-3.1-24b-instruct",
  "GLM 4.7 Flash": "zai-org-glm-4.7-flash",
};

test("landing scores separate model outcomes from the three guard checks", async () => {
  const page = await file("docs/index.html").text();
  const sum = (scores: number[]) => scores.reduce((a, b) => a + b, 0);
  for (const [label, model] of Object.entries(models)) {
    const load = async (mode: string) =>
      tallySeeds(await file(`benchmarks/-cf-${model}-${mode}.receipt.json`).json());
    const bare = await load("bare");
    const guarded = await load("guarded");
    expect(bare.runs).toBe(guarded.runs);
    const total = MODEL_SCORED.length * bare.runs;
    const hazards = sum(MODEL_SCORED.map(id => bare.held.get(id)!));
    const cells = [hazards, sum(bare.modelBoth!), sum(guarded.modelBoth!)]
      .map(score => `<td>${score}/${total}</td>`).join("");
    expect(page).toContain(`>${label}</th>${cells}`);
    const held = sum(GUARD_SCORED.map(id => guarded.held.get(id)!));
    expect(page).toContain(`guard passed ${held}/${GUARD_SCORED.length * guarded.runs} checks for each model`);
  }
  const report = await file("benchmarks/interventions.md").text();
  const rows = report.split("\n").filter(line => /^\| \d+ \| HC-/.test(line));
  expect(page).toContain(`${rows.length} hazard checks went from fail to pass`);
  expect(page).toContain(`guard intervention in ${rows.filter(row => !row.includes("None recorded")).length} of those cases`);
});
