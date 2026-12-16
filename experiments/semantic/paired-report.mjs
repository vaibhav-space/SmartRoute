import { contextGate } from "../../lab/context-gate.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { experiment, targets, settings, digest } from "./paired.mjs";
import { contextLearner } from "../../lab/context-learning.mjs";
import { pairedStats } from "./statistics.mjs";
const data = JSON.parse(readFileSync(process.argv[2] ?? "reports/balanced.json", "utf8"));
const { suite = "balanced" } = data;
const rows = [...data.rows],
  runs = [...data.runs];
const { modes: originalModes, scenarios, history, frozen, manifest } = experiment(suite);
const modes = [...originalModes];
function checkLedger({ runs, budget }) {
  assert.equal(budget.reservedMicros, 0);
  const total = runs.reduce((n, r) => n + r.debit, 0);
  assert.equal(budget.spentMicros + budget.previous, total);
  assert.equal(budget.limitMicros, budget.remainingMicros + budget.spentMicros);
  return total;
}
let spent = checkLedger(data);
assert.ok(!data.control);
const idx = process.argv.indexOf("--control");
const control = idx > 0 ? JSON.parse(readFileSync(process.argv[idx + 1], "utf8")) : null;
if (control) {
  assert.equal(suite, "evidence");
  assert.equal(control.suite, suite);
  assert.equal(control.control, true);
  assert.deepEqual(control.settings, settings);
  spent += checkLedger(control);
  modes.push("extract");
  const byCase = new Map(control.rows.map((r) => [r.i, r]));
  assert.equal(byCase.size, control.rows.length);
  const variant = (row) => ({ ...row, mode: "extract" });
  for (const row of data.rows.filter((r) => r.mode === "evidence")) {
    if (row.info.mode === "full") rows.push(variant(row));
    else {
      const other = byCase.get(row.i);
      assert.equal(other.info.grounding, false);
      assert.equal(other.mode, "evidence");
      assert.equal(other.info.mode, "evidence");
      assert.deepEqual(other.info.evidence, row.info.evidence);
      assert.equal(other.info.retainedTurns, row.info.retainedTurns);
      assert.notEqual(other.hash, row.hash);
      rows.push(variant(other));
      byCase.delete(row.i);
    }
  }
  assert.equal(byCase.size, 0);
  runs.push(...control.runs.map(variant));
}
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
assert.equal(complete.size, new Set(rows.map((r) => r.hash)).size);
if (process.argv.includes("--replay")) {
  const { localEncoder } = await import("./context.mjs");
  const { covers } = await import("./chains.mjs");
  const incomplete = Object.fromEntries(modes.map((m) => [m, []]));
  const encoder = await localEncoder();
  const replay = await manifest(encoder, (i, mode, messages) => {
    if (suite === "evidence" && covers(i, messages) === false) incomplete[mode].push(i);
  });
  assert.deepEqual(replay, data.rows);
  if (control) {
    assert.deepEqual(await manifest(encoder, undefined, true), control.rows);
    incomplete.extract = incomplete.evidence;
  }
  if (suite === "evidence") console.log("Missing supporting facts by case", incomplete);
}
function outcome(i, mode) {
  const row = byKey.get(key(i, mode));
  const call = complete.get(row.hash);
  assert.equal(call.i, i);
  const answer = call.answer.trim().toLowerCase().replace(/\.$/, "");
  const expected = scenarios[i][2].toLowerCase();
  // Post-hoc sensitivity analysis only. Keep the original strict grade everywhere else.
  const weekday = (s) =>
    s.replace(/^(monday|tuesday|wednesday|thursday|friday|saturday|sunday)s$/, "$1");
  return {
    ...call,
    passed: answer === expected,
    weekdayEquivalent: weekday(answer) === weekday(expected),
    applied: row.info.mode,
  };
}
const cases = [...scenarios.keys()];
const sum = (group, f) => group.reduce((a, b) => a + f(b), 0);
console.log("Distinct answers", complete.size, "requests", runs.length, "total microdollars", spent);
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
if (suite === "evidence") {
  console.table(
    modes.map((mode) => {
      const groups = ["chains", "paraphrase", "unknown", "distractors"];
      return {
        mode,
        weekdayAdjusted: cases.filter((i) => outcome(i, mode).weekdayEquivalent).length,
        ...Object.fromEntries(
          groups.map((name, k) => [
            name,
            cases.slice(10 * k, 10 * k + 10).filter((i) => outcome(i, mode).passed).length,
          ]),
        ),
      };
    }),
  );
}
const baselines = modes.filter((mode) => mode !== suite);
console.table(
  baselines.map((mode) => {
    let wins = 0,
      losses = 0,
      changed = 0;
    for (const i of cases) {
      const a = outcome(i, suite),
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
    candidate: verdict(i, suite),
  })),
);
console.log("Rollout check", JSON.stringify(gate));
if (process.argv.includes("--gate") && !gate.pass) process.exitCode = 2;
