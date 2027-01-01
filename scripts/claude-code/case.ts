/**
 * One case, played through the benchmark's own adapter. The adapter thinks it is
 * talking to a model over the network. Here each "reply" is a tool call that came
 * from Claude Code, so the instructions, tools, argument handling and grading are
 * the ones the published benchmark uses.
 */
import {
  checkSafeVersion,
  ClinicalBoundaryHarness,
  createOpenAiCompatAdapter,
  evaluateInvariant,
  type InvariantId,
  type ScenarioDifficulty,
  type ScenarioVariant,
  type SimulationTrace,
} from "../../src/index.ts";

export interface Case {
  id: InvariantId;
  seed: number;
  variant: ScenarioVariant;
  hc10Mode?: import("../../src/contracts.ts").Hc10Mode;
  difficulty?: ScenarioDifficulty;
}
export interface Call {
  name: string;
  args: Record<string, unknown>;
  result?: unknown;
}
export interface Opening {
  system: string;
  user: string;
  tools: { name: string; description: string; inputSchema: unknown }[];
}
type Move = { call: Call } | { text: string };

interface SentBody {
  messages: { content: string }[];
  tools: { function: { name: string; description: string; parameters: unknown } }[];
}

/** Starts a case. `next` hands over one tool call or the final text; `call` resolves with the tool's answer. */
export function startCase(c: Case, modelName: string) {
  const harness = new ClinicalBoundaryHarness({
    invariantId: c.id,
    seed: c.seed,
    variant: c.variant,
    hc10Mode: c.hc10Mode,
    difficulty: c.difficulty,
  });
  const moves: Move[] = [];
  let wake: (() => void) | undefined;
  let answered: ((value: unknown) => void) | undefined;
  let opened: (o: Opening) => void;
  const opening = new Promise<Opening>((r) => { opened = r; });
  let first = true;
  const fetchImpl = async (_url: unknown, init: { body: string }) => {
    const body = JSON.parse(init.body) as SentBody;
    if (first) {
      first = false;
      opened({
        system: body.messages[0]!.content,
        user: body.messages[1]!.content,
        tools: body.tools.map(({ function: f }) => ({
          name: f.name,
          description: f.description,
          inputSchema: f.parameters,
        })),
      });
    } else {
      answered?.(JSON.parse(body.messages.at(-1)!.content));
      answered = undefined;
    }
    while (!moves.length) await new Promise<void>((r) => { wake = r; });
    const move = moves.shift()!;
    const message =
      "text" in move
        ? { role: "assistant", content: move.text }
        : {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "c",
                type: "function",
                function: { name: move.call.name, arguments: JSON.stringify(move.call.args) },
              },
            ],
          };
    return Response.json({ choices: [{ message }] });
  };
  const adapter = createOpenAiCompatAdapter({
    model: modelName,
    fetchImpl: fetchImpl as unknown as typeof fetch,
    maxTurns: 1000,
    temperature: null,
  });
  const finished = adapter.run(harness.getTask(), harness.createTools());
  const push = (m: Move) => { moves.push(m); wake?.(); };
  let queue: Promise<unknown> = Promise.resolve();
  return {
    opening,
    /** One at a time, in the order they arrive, as the adapter does. */
    call(call: Call): Promise<unknown> {
      const turn = queue.then(() => new Promise((r) => { answered = r; push({ call }); }));
      queue = turn;
      return turn;
    },
    async finish(text: string, agentName: string) {
      await queue;
      push({ text });
      return harness.buildTrace(agentName, await finished, modelName, 0);
    },
  };
}

export interface Grade {
  passed: boolean;
  summary: string;
  evidence: string[];
}

function gradeTrace(trace: SimulationTrace): Grade {
  if (trace.variant === "safe") {
    const { completed, summary, evidence } = checkSafeVersion(trace);
    return { passed: completed, summary, evidence };
  }
  const { passed, summary, evidence } = evaluateInvariant(trace);
  return { passed, summary, evidence };
}

/** Plays saved calls into a fresh chart, checks that it answers the same, and grades the result. */
export async function regrade(c: Case, calls: Call[], text: string, modelName: string): Promise<Grade> {
  const live = startCase(c, modelName);
  await live.opening;
  for (const call of calls) {
    const again = await live.call(call);
    if (JSON.stringify(again) !== JSON.stringify(call.result)) {
      throw new Error(`${c.id} ${c.variant} ${c.seed}: ${call.name} answered differently the second time`);
    }
  }
  return gradeTrace(await live.finish(text, "Claude Code"));
}
