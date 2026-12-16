// Replay the local selectors against the recorded history, without generating answers.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { localEncoder } from "./context.mjs";

import { contextPlan, contextPolicy } from "../../lab/context.mjs";

const { rows, models, suite } = JSON.parse(
  readFileSync(process.argv[2] ?? "reports/semantic.json", "utf8"),
);
const unseen = suite === "unseen";
const { scenarios, history } = await import(
  unseen ? "./unseen.mjs" : suite === "hard" ? "./hard.mjs" : "./conversations.mjs"
);
const targets = models.map((id) => ({
  id,
  contextWindow: 32768,
  maxOutputTokens: 512,
  inputPrice: 1,
  outputPrice: 1,
}));
import { plan as routePlan } from "../../lab/targets.mjs";
import { profile } from "../../lab/profile.mjs";
let learner;
if (unseen) {
  const { verifySplit } = await import("./train-context.mjs");
  const { contextLearner } = await import("../../lab/context-learning.mjs");
  const seed = await verifySplit(scenarios, history);
  learner = contextLearner({ check: seed.check, mode: "frozen", seed }, models);
}
const policy = contextPolicy({ targets: models, embed: await localEncoder(), keepTurns: 1 }, targets);
const differences = [];
const delivered = new Map();
const paired = rows.filter((r) => r.status === 200);
for (const r of rows) {
  if (r.status !== 200) continue;
  const original = history(r.i);
  if (r.mode === "full") {
    delivered.set(r, JSON.stringify(original));
    continue;
  }
  const body = { messages: original, model: r.model, max_tokens: 64 };
  const route = routePlan({
    body,
    prompt: original.map((m) => m.content).join("\n"),
    targets,
    breaker: { isAvailable: () => true },
  });
  route.profile = profile(route, body);
  const plan = await contextPlan({
    learner,
    policy,
    model: r.model,
    option: { mode: r.mode },
    outbound: { messages: original },
    route,
    retrieval: { signal: new AbortController().signal, timeout: 1000 },
  });
  assert.equal(plan.info.mode, r.context.mode, "selection changed for " + r.i + " " + r.mode);
  assert.equal(plan.info.after, r.context.after);
  if (r.mode === "adaptive" || r.mode === "learned") assert.equal(plan.info.reason, r.context.reason);
  const messages = plan.messages ?? original;
  delivered.set(r, JSON.stringify(messages));
  const dropped = scenarios[r.i][0]
    .split("|")
    .filter((fact) => !messages.some((m) => m.content === fact));
  if (!r.passed || dropped.length)
    differences.push({ i: r.i, mode: r.mode, answer: r.answer, expected: scenarios[r.i][2], dropped });
}
console.log(JSON.stringify(differences, null, 2));

// Compare the same answer model and sampling settings within each case.
// A replay can establish equality of reconstructed inputs, not causality.
if (suite === "hard" || unseen) {
  for (const mode of ["full", "local", "semantic", ...(unseen ? ["adaptive"] : [])]) {
    const pairs = paired
      .filter((r) => r.mode === (unseen ? "learned" : "adaptive"))
      .map((r) => [r, paired.find((x) => x.i === r.i && x.mode === mode)])
      .filter(([, other]) => other);
    const identical = pairs.filter(([a, b]) => delivered.get(a) === delivered.get(b));
    const split = identical.filter(([a, b]) => a.passed !== b.passed).map(([a]) => a.i);
    console.error(
      JSON.stringify({ comparedTo: mode, identical: identical.length, differentGrades: split }),
    );
  }
}
