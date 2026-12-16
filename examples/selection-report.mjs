import { readFileSync } from "node:fs";
import { cases, history } from "./histories.mjs";
import { selectTurns } from "../lab/select.mjs";
import assert from "node:assert/strict";

const { rows, budget } = JSON.parse(readFileSync(process.argv[2] ?? "reports/selection.json", "utf8"));
const modes = ["full", "local", "auto", "manual"];
const sum = (data, f) => data.reduce((n, r) => n + f(r), 0);
const median = (values) => {
  const v = [...values].sort((a, b) => a - b);
  return v.length ? (v[Math.floor((v.length - 1) / 2)] + v[Math.floor(v.length / 2)]) / 2 : null;
};
const paired = new Set();
const answered = new Set();
for (const r of rows) {
  const key = r.i + ":" + r.mode;
  assert.ok(!answered.has(key), "Unexpected rerun after a completed answer");
  if (r.status === 200) answered.add(key);
}
const latest = [...new Map(rows.map((r) => [r.i + ":" + r.mode, r])).values()];
for (const i of cases.keys()) {
  const group = latest.filter((r) => r.i === i);
  assert.deepEqual(group.map((r) => r.mode).sort(), [...modes].sort());
  if (group.every((r) => r.status === 200)) paired.add(i);
}
assert.equal(latest.length, cases.length * modes.length);
for (const r of rows) {
  assert.equal(
    r.passed,
    r.status === 200 && r.answer.toLowerCase().replace(/\.$/, "") === cases[r.i][2].toLowerCase(),
  );
  assert.equal(r.costMicros, sum(r.attempts ?? [], (a) => a.costMicros) + (r.context?.costMicros ?? 0));
  if (r.mode === "local" && r.context?.mode === "local" && r.status === 200) {
    const messages = history(r.i);
    const selected = selectTurns(messages.slice(1, -1), messages.at(-1).content);
    assert.equal(selected?.retainedTurns, r.context.retainedTurns);
    assert.equal(selected?.olderTurns, r.context.olderTurns);
  }
  if (r.mode !== "auto") assert.ok(!r.context?.called);
}
assert.equal(budget.reservedMicros, 0);
assert.equal(
  budget.attempts,
  sum(rows, (r) => (r.attempts?.length ?? 0) + Number(Boolean(r.context?.called))),
);
assert.equal(budget.remainingMicros, budget.limitMicros - budget.spentMicros);
assert.equal(
  budget.spentMicros,
  sum(rows, (r) => r.costMicros),
);
for (const [label, set] of [
  ["All requests", rows],
  ["Final outcomes", latest],
  ["All four returned HTTP 200", latest.filter((r) => paired.has(r.i))],
]) {
  console.log(label);
  console.table(
    modes.map((mode) => {
      const data = set.filter((r) => r.mode === mode);
      const calls = data.flatMap((r) => [
        ...(r.attempts ?? []),
        ...(r.context?.called ? [r.context] : []),
      ]);
      return {
        mode,
        total: data.length,
        correct: data.filter((r) => r.passed).length,
        httpErrors: data.filter((r) => r.status !== 200).length,
        shortened: data.filter((r) => r.status === 200 && r.context?.after < r.context?.before).length,
        calls: calls.length,
        unknownUsage: calls.filter((c) => c.inputTokens == null).length,
        answerInput: sum(data, (r) => sum(r.attempts ?? [], (a) => a.inputTokens ?? 0)),
        reportedInput: sum(calls, (c) => c.inputTokens ?? 0),
        debitMicros: sum(data, (r) => r.costMicros),
        medianMs: median(data.map((r) => r.ms).filter(Number.isFinite)),
      };
    }),
  );
}
