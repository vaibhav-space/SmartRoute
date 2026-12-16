// Replay the local selectors against the recorded history, without generating answers.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { localEncoder } from "./context.mjs";

import { contextPlan, contextPolicy } from "../../lab/context.mjs";

const { rows, models, suite } = JSON.parse(
  readFileSync(process.argv[2] ?? "reports/semantic.json", "utf8"),
);
const { scenarios, history } = await import(suite === "hard" ? "./hard.mjs" : "./conversations.mjs");
const targets = models.map((id) => ({ id }));
const policy = contextPolicy({ targets: models, embed: await localEncoder(), keepTurns: 1 }, targets);
const differences = [];
for (const r of rows) {
  if (r.status !== 200 || r.mode === "full") continue;
  const original = history(r.i);
  const plan = await contextPlan({
    policy,
    model: r.model,
    option: { mode: r.mode },
    outbound: { messages: original },
    route: {},
    retrieval: { signal: new AbortController().signal, timeout: 1000 },
  });
  assert.equal(plan.info.mode, r.context.mode, "selection changed for " + r.i + " " + r.mode);
  assert.equal(plan.info.after, r.context.after);
  if (r.mode === "adaptive") assert.equal(plan.info.reason, r.context.reason);
  const messages = plan.messages ?? original;
  const dropped = scenarios[r.i][0]
    .split("|")
    .filter((fact) => !messages.some((m) => m.content === fact));
  if (!r.passed || dropped.length)
    differences.push({ i: r.i, mode: r.mode, answer: r.answer, expected: scenarios[r.i][2], dropped });
}
console.log(JSON.stringify(differences, null, 2));
