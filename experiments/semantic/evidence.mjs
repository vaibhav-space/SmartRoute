// Independent of answer grading. Only the evaluator sees the annotated fact indexes.
import assert from "node:assert/strict";
import { contextPlan, contextPolicy } from "../../lab/context.mjs";
import { localEncoder } from "./context.mjs";
import { history, scenarios } from "./hard.mjs";

// Facts needed to recover the answer, in source order. Omit unanswerable cases.
function support(i) {
  if (i < 20) return [0];
  if (i < 30) return [[2], [2], [2], [2], [0], [0, 2, 3], [1], [2], [2, 3], [3]][i - 20];
  return [0, 1, 2];
}

const targets = [{ id: "answer" }];
const policy = contextPolicy(
  { targets: ["answer"], keepTurns: 1, embed: await localEncoder() },
  targets,
);
for (const mode of ["full", "local", "semantic", "adaptive"]) {
  const misses = [];
  let shortened = 0;
  for (let i = 0; i < 36; i++) {
    const original = history(i);
    const plan = await contextPlan({
      model: "answer",
      policy,
      route: {},
      option: { mode },
      outbound: { messages: original },
      retrieval: { signal: new AbortController().signal, timeout: 1000 },
    });
    const sent = plan.messages ?? original;
    const facts = scenarios[i][0].split("|");
    if (sent.length < original.length) shortened++;
    const missing = support(i).filter((k) => {
      assert.ok(original.some((m) => m.content === facts[k]));
      return !sent.some((m) => m.content === facts[k]);
    });
    if (missing.length) misses.push({ i, missing });
  }
  console.log(JSON.stringify({ mode, shortened, retained: 36 - misses.length, cases: 36, misses }));
}
