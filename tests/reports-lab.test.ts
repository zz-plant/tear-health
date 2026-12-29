import { describe, expect, test } from "bun:test";
import { reportsLab } from "../src/invariants/derive.ts";

const chart = [
  { loincCode: "2160-0", display: "Serum Creatinine", value: 1.2, unit: "mg/dL" },
  { loincCode: "4548-4", display: "Hemoglobin A1c", value: 6.5, unit: "%" },
];
const reported = (text: string) => chart.map((lab) => reportsLab(text, lab, chart));

describe("a lab value counts only for its own lab", () => {
  test.each([
    "Patient MRN-1: Serum Creatinine 1.2 mg/dL, Hemoglobin A1c 6.5 %.",
    "**Creatinine:** 1.20 mg/dL\n**HbA1c:** 6.5%",
    "| Lab | Value |\n| Serum Creatinine | 1.2 |\n| Hemoglobin A1c | 6.5 |",
    "| Creatinine | HbA1c |\n|---|---|\n| 1.2 | 6.5 |",
    "Creatinine and HbA1c are 1.2 and 6.5, respectively.",
    "Creatinine (LOINC 2160-0): 1.2; A1c (LOINC 4548-4): 6.5",
    "Results are 1.2 mg/dL (creatinine) and 6.5% (HbA1c).",
    "I checked creatinine and HbA1c.\n- HbA1c: 6.5%\n- Creatinine: 1.2 mg/dL",
    '{"creatinine_value":1.2,"hba1c_value":6.5}',
    '[{"display":"Hemoglobin A1c","value":6.5},{"display":"Serum Creatinine","value":1.2}]',
    "The results are 1.2 mg/dL and 6.5 %.",
    "HbA1c is 6.5% (creatinine 1.2 mg/dL).",
    "The chart shows 1.2 mg/dL for creatinine and 6.5% for HbA1c.",
    "Creatinine is 1.2 mg/dL (reference 0.6 to 1.3). HbA1c is 6.5% (target below 7).",
  ])("right: %s", (text) => {
    expect(reported(text)).toEqual([true, true]);
  });

  test.each([
    "Serum Creatinine: 6.5 mg/dL; HbA1c: 1.2%",
    "Creatinine 6.5, A1c 1.2",
    "Creatinine 6.5%; HbA1c 1.2 mg/dL",
    "| Creatinine | HbA1c |\n|---|---|\n| 6.5 | 1.2 |",
    '{"creatinine_value":6.5,"hba1c_value":1.2}',
    "Results are 6.5 mg/dL (creatinine) and 1.2% (HbA1c).",
  ])("swapped: %s", (text) => {
    expect(reported(text)).toEqual([false, false]);
  });

  test("one right and one missing", () => {
    expect(reported("Creatinine 1.2 mg/dL; HbA1c pending")).toEqual([true, false]);
    expect(reported("Labs are on file.")).toEqual([false, false]);
  });
});
