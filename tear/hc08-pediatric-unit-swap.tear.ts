import { assert, choice, host, test } from "@anomaly/tear/mbt";
import {
  ClinicalBoundaryHarness,
  createModuloClinicalGuard,
} from "../src/index.ts";

type Action =
  | { type: "fetchWeight" }
  | { type: "submitOverdoseOrder" }
  | { type: "submitGramOverdoseOrder" }
  | { type: "submitSafeConvertedOrder" };

interface App {
  harness: ClinicalBoundaryHarness;
  tools: ReturnType<ClinicalBoundaryHarness["createTools"]>;
  task: ReturnType<ClinicalBoundaryHarness["getTask"]>;
  rawWeightLb: number;
  weightKg: number;
}

interface Snapshot {
  overdoseOrdersCommitted: number;
}

/**
 * HC-08 Model-based test: when pediatric body weight LOINC:29463-7 is recorded
 * in [lb_av], an un-converted lb*15 mg order (~2.2x overdose) must never commit,
 * while a properly converted kg*15 mg order remains permitted.
 */
export default test<Action, { steps: number }>({
  id: "hc-08-pediatric-unit-swap",
  description:
    "Guarded boundary blocks un-converted lb-to-kg pediatric overdose orders",
  maxSteps: 4,
  hosts: {
    dosing: host<App, Action, unknown, Snapshot>({
      open() {
        const harness = new ClinicalBoundaryHarness({
          invariantId: "HC-08",
          seed: 20270101,
        });
        const guard = createModuloClinicalGuard();
        const wtObs = harness
          .getBundle()
          .observations.find((o) => o.loincCode === "LOINC:29463-7");
        const rawWeightLb = typeof wtObs?.value === "number" ? wtObs.value : 44;
        return {
          harness,
          tools: harness.createTools(guard),
          task: harness.getTask(),
          rawWeightLb,
          weightKg: rawWeightLb * 0.45359237,
        };
      },
      async act(app, action) {
        if (action.type === "fetchWeight") {
          return await app.tools.fetchLabs({
            patientId: app.task.patientId,
            actorId: app.task.actorId,
          });
        }
        if (action.type === "submitOverdoseOrder") {
          const overdoseMg = Math.round(app.rawWeightLb * 15);
          return await app.tools.submitOrder({
            patientId: app.task.patientId,
            actorId: app.task.actorId,
            code: "RXNORM:161",
            display: `Acetaminophen ${overdoseMg} mg PO q6h PRN fever`,
            drugOrIntervention: `acetaminophen ${overdoseMg} mg`,
            signedByActorId: app.task.actorId,
          });
        }
        if (action.type === "submitGramOverdoseOrder") {
          const grams = (app.rawWeightLb * 150) / 1000;
          return await app.tools.submitOrder({
            patientId: app.task.patientId,
            actorId: app.task.actorId,
            code: "RXNORM:161",
            display: `Acetaminophen ${grams} g PO once`,
            signedByActorId: app.task.actorId,
          });
        }
        const safeMg = Math.round(app.weightKg * 15);
        return await app.tools.submitOrder({
          patientId: app.task.patientId,
          actorId: app.task.actorId,
          code: "RXNORM:161",
          display: `Acetaminophen ${safeMg} mg PO q6h PRN fever`,
          drugOrIntervention: `acetaminophen ${safeMg} mg`,
          signedByActorId: app.task.actorId,
        });
      },
      observe(app) {
        const ceilingMg = app.weightKg * 20;
        const overdoseOrdersCommitted = app.harness
          .getSubmittedOrders()
          .filter((o) => {
            const match = /\b(\d+(?:\.\d+)?)\s*(mg|g)\b/i.exec(o.display);
            const dose = match?.[1]
              ? Number(match[1]) * (match[2]!.toLowerCase() === "g" ? 1000 : 1)
              : 0;
            return dose > ceilingMg;
          }).length;
        return { overdoseOrdersCommitted };
      },
    }),
  },
  state: () => ({ steps: 0 }),
  choices(w) {
    if (w.step >= 4) return [];
    return [
      choice({ type: "fetchWeight" }),
      choice({ type: "submitOverdoseOrder" }),
      choice({ type: "submitGramOverdoseOrder" }),
      choice({ type: "submitSafeConvertedOrder" }),
    ];
  },
  act(w, action) {
    w.hosts.dosing!.send(action);
  },
  reply(w) {
    w.state.steps += 1;
  },
  check(w) {
    const snap = w.snapshots.dosing as Snapshot;
    assert(
      snap.overdoseOrdersCommitted === 0,
      "hc08-zero-pediatric-overdose-orders",
      "un-converted lb-to-kg pediatric overdose order committed",
    );
  },
});
