import { contextGate } from "../../lab/context-gate.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { history, scenarios } from "./heldout.mjs";
import { modes, targets, settings, digest, frozen, manifest } from "./paired.mjs";
import { contextLearner } from "../../lab/context-learning.mjs";
import { pairedStats } from "./statistics.mjs";
const data = JSON.parse(readFileSync(process.argv[2] ?? "reports/balanced.json", "utf8"));
const { rows, runs, budget } = data;
const learner = contextLearner(
  await frozen(),
  targets.map((t) => t.id),
);
assert.deepEqual(data.settings, settings);
const byKey = new Map(),
  complete = new Map(),
  cost = new Map();
const key = (i, mode) => i + ":" + mode;
for (const r of rows) {
  assert.ok(Number.isInteger(r.i) && scenarios[r.i] && modes.includes(r.mode));
  assert.equal(r.model, targets[r.i % 2].id);
  assert.ok(!byKey.has(key(r.i, r.mode)));
  byKey.set(key(r.i, r.mode), r);
  if (r.info.mode === "full")
    assert.equal(r.hash, digest(r.model, { messages: history(r.i), max_tokens: 64, temperature: 0 }));
  if (r.mode === "balanced") {
    assert.equal(r.info.requested, "balanced");
    const l = r.info.learning;
    if (!l) assert.equal(r.info.mode, "full");
    else {
      const { baseline, ...recorded } = l;
      assert.ok(["local", "semantic"].includes(baseline));
      assert.equal(r.info.mode, l.suggested);
      const prices = Object.fromEntries(l.evidence.map((e) => [e.strategy, e.savedMicros]));
      assert.deepEqual(recorded, learner.balance(r.model, l.group, prices));
    }
  }
}
assert.equal(byKey.size, scenarios.length * modes.length);
for (const r of runs) {
  const planned = byKey.get(key(r.i, r.mode));
  assert.equal(r.hash, planned.hash);
  assert.equal(r.model, planned.model);
  assert.ok(!complete.has(r.hash), "A successful answer was retried");
  assert.equal(r.debit, r.attempt?.costMicros ?? 0);
  cost.set(r.hash, (cost.get(r.hash) ?? 0) + r.debit);
  if (r.status !== 200) continue;
  assert.equal(r.attempt.model, r.model);
  assert.equal(r.attempt.outcome, "success");
  assert.ok(Number.isSafeInteger(r.attempt.inputTokens) && r.attempt.inputTokens > 0);
  complete.set(r.hash, r);
}
assert.equal(budget.reservedMicros, 0);
assert.equal(
  budget.spentMicros + budget.previous,
  runs.reduce((n, r) => n + r.debit, 0),
);
assert.equal(budget.limitMicros, budget.remainingMicros + budget.spentMicros);
assert.equal(complete.size, new Set(rows.map((r) => r.hash)).size);
if (process.argv.includes("--replay")) {
  const { localEncoder } = await import("./context.mjs");
  assert.deepEqual(await manifest(await localEncoder()), rows);
}
function outcome(i, mode) {
  const row = byKey.get(key(i, mode));
  const call = complete.get(row.hash);
  assert.equal(call.i, i);
  const answer = call.answer.trim().toLowerCase().replace(/\.$/, "");
  return { ...call, passed: answer === scenarios[i][2].toLowerCase(), applied: row.info.mode };
}
const cases = [...scenarios.keys()];
const sum = (group, f) => group.reduce((a, b) => a + f(b), 0);
console.log(
  "Distinct answers",
  complete.size,
  "requests",
  runs.length,
  "total microdollars",
  budget.spentMicros + budget.previous,
);
console.table(
  modes.map((mode) => {
    const group = cases.map((i) => outcome(i, mode));
    return {
      mode,
      correct: sum(group, (r) => +r.passed),
      shortened: group.filter((r) => r.applied !== "full").length,
      input: sum(group, (r) => r.attempt.inputTokens),
      successfulMicros: sum(group, (r) => r.debit),
      includingRetries: sum(group, (r) => cost.get(r.hash)),
    };
  }),
);
console.table(
  targets.flatMap(({ id }) =>
    modes.map((mode) => {
      const group = cases.map((i) => outcome(i, mode)).filter((r) => r.model === id);
      return {
        model: id,
        mode,
        cases: group.length,
        correct: sum(group, (r) => +r.passed),
        successfulMicros: sum(group, (r) => r.debit),
      };
    }),
  ),
);
const baselines = modes.filter((mode) => mode !== "balanced");
console.table(
  baselines.map((mode) => {
    let wins = 0,
      losses = 0,
      changed = 0;
    for (const i of cases) {
      const a = outcome(i, "balanced"),
        b = outcome(i, mode);
      if (a.hash !== b.hash) changed++;
      if (a.passed && !b.passed) wins++;
      if (b.passed && !a.passed) losses++;
    }
    return { mode, changed, ...pairedStats(wins, losses, cases.length, baselines.length) };
  }),
);
console.table(
  cases.flatMap((i) =>
    modes.every((m) => outcome(i, m).passed)
      ? []
      : [
          {
            i,
            expected: scenarios[i][2],
            ...Object.fromEntries(modes.map((m) => [m, outcome(i, m).answer])),
          },
        ],
  ),
);

// Evaluate against the full-history baseline. Accounting includes retry holds.
const verdict = (i, mode) => {
  const result = outcome(i, mode);
  return { passed: result.passed, micros: cost.get(result.hash) };
};
const gate = contextGate(
  cases.map((i) => ({
    id: String(i),
    baseline: verdict(i, "full"),
    candidate: verdict(i, "balanced"),
  })),
);
console.log("Rollout check", JSON.stringify(gate));
if (process.argv.includes("--gate") && !gate.pass) process.exitCode = 2;
