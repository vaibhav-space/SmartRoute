// Offline consistency checks for every recorded request, including failed attempts.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { scenarios } from "./conversations.mjs";
const { models, rows, budget } = JSON.parse(
  readFileSync(process.argv[2] ?? "reports/semantic.json", "utf8"),
);
const modes = ["full", "local", "semantic"];
const sum = (a, f) => a.reduce((n, r) => n + f(r), 0);
function median(values) {
  const v = values.sort((a, b) => a - b);
  return v.length ? (v[Math.floor(v.length / 2)] + v[Math.floor((v.length - 1) / 2)]) / 2 : null;
}
const answers = new Map();
for (const r of rows) {
  const key = r.i + ":" + r.mode;
  assert.ok(Number.isInteger(r.i) && scenarios[r.i] && modes.includes(r.mode));
  assert.equal(r.model, models[r.i % 2]);
  assert.ok(!answers.has(key), "An answered case was retried");
  assert.equal(r.debit, r.attempt?.costMicros ?? 0);
  assert.equal(
    r.passed,
    r.status === 200 && r.answer.toLowerCase().replace(/\.$/, "") === scenarios[r.i][2].toLowerCase(),
  );
  if (r.status !== 200) continue;
  assert.equal(r.attempt.model, r.model);
  assert.equal(r.attempt.outcome, "success");
  assert.ok(Number.isFinite(r.attempt.inputTokens) && r.attempt.inputTokens > 0);
  assert.ok(!r.context?.called);
  if (r.context?.mode === r.mode) assert.ok(r.context.after < r.context.before);
  else assert.equal(r.context?.mode ?? "full", "full");
  answers.set(key, r);
}
assert.equal(answers.size, scenarios.length * modes.length);
assert.equal(budget.reservedMicros, 0);
assert.equal(
  budget.spentMicros + budget.previous,
  sum(rows, (r) => r.debit),
);
assert.equal(budget.remainingMicros + budget.spentMicros, budget.limitMicros);
for (const [name, start, end] of [
  ["All", 0, 36],
  ["Paraphrases", 0, 12],
  ["Corrections", 12, 20],
  ["Linked facts", 20, 28],
  ["Other", 28, 36],
]) {
  console.log(name);
  console.table(
    modes.map((mode) => {
      const attempts = rows.filter((r) => r.mode === mode && r.i >= start && r.i < end);
      const completed = attempts.filter((r) => r.status === 200);
      return {
        mode,
        completed: completed.length,
        strict: completed.filter((r) => r.passed).length,
        compressed: completed.filter((r) => r.context?.mode === mode).length,
        input: sum(completed, (r) => r.attempt.inputTokens),
        medianMs: median(completed.map((r) => r.ms)),
        errors: attempts.length - completed.length,
        finalMicros: sum(completed, (r) => r.debit),
        allMicros: sum(attempts, (r) => r.debit),
      };
    }),
  );
}
console.table(
  scenarios.flatMap(([, question, expected], i) => {
    const group = modes.map((m) => answers.get(i + ":" + m));
    if (group.every((r) => r.passed)) return [];
    return [{ i, expected, ...Object.fromEntries(group.map((r) => [r.mode, r.answer])) }];
  }),
);
