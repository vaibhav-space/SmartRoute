// Offline consistency checks for every recorded request, including failed attempts.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const {
  models,
  rows,
  budget,
  suite = "semantic",
} = JSON.parse(readFileSync(process.argv[2] ?? "reports/semantic.json", "utf8"));
assert.ok(["semantic", "hard", "unseen"].includes(suite));
const hard = suite === "hard";
const unseen = suite === "unseen";
const { scenarios, history } = await import(
  unseen ? "./unseen.mjs" : hard ? "./hard.mjs" : "./conversations.mjs"
);
const modes = ["full", "local", "semantic"];
if (hard || unseen) modes.push("adaptive");
let learner;
if (unseen) {
  modes.push("learned");
  const { verifySplit } = await import("./train-context.mjs");
  const { contextLearner } = await import("../../lab/context-learning.mjs");
  const seed = await verifySplit(scenarios, history);
  learner = contextLearner({ check: seed.check, mode: "frozen", seed }, models);
}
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
  const applied = r.context?.mode ?? "full";
  if (r.mode === "learned") {
    assert.equal(r.context.requested, "learned");
    assert.ok(["local", "semantic", "full"].includes(applied));
    const info = r.context.learning;
    if (info) {
      const { baseline, ...decision } = info;
      assert.deepEqual(decision, learner.decide(r.model, info.group));
      assert.ok(["local", "semantic"].includes(baseline));
      const expected = decision.suggested === "adaptive" ? baseline : decision.suggested;
      if (applied !== "full" || r.context.reason === "verified_quality") assert.equal(applied, expected);
    } else assert.equal(applied, "full");
  } else if (r.mode === "adaptive") {
    assert.equal(r.context.requested, "adaptive");
    assert.ok(["full", "local", "semantic"].includes(applied));
    assert.ok(r.context.reason);
    if (applied === "local") assert.equal(r.context.reason, "lexical_match");
    if (applied === "semantic") assert.equal(r.context.reason, "semantic_match");
  } else assert.ok(applied === "full" || applied === r.mode);
  if (applied !== "full") assert.ok(r.context.after <= r.context.before * 0.9);
  answers.set(key, r);
}
assert.equal(answers.size, scenarios.length * modes.length);
assert.equal(budget.reservedMicros, 0);
assert.equal(
  budget.spentMicros + budget.previous,
  sum(rows, (r) => r.debit),
);
assert.equal(budget.remainingMicros + budget.spentMicros, budget.limitMicros);
const groups = unseen
  ? [
      ["All", 0, 32],
      ["References", 0, 8],
      ["Paraphrases", 8, 20],
      ["Linked facts", 20, 24],
      ["Revisions", 24, 28],
      ["Unanswerable", 28, 32],
    ]
  : hard
    ? [
        ["All", 0, 40],
        ["Similar references", 0, 10],
        ["Paraphrases", 10, 20],
        ["Revisions and exceptions", 20, 30],
        ["Linked facts", 30, 36],
        ["Unanswerable", 36, 40],
      ]
    : [
        ["All", 0, 36],
        ["Paraphrases", 0, 12],
        ["Corrections", 12, 20],
        ["Linked facts", 20, 28],
        ["Other", 28, 36],
      ];
for (const [name, start, end] of groups) {
  console.log(name);
  console.table(
    modes.map((mode) => {
      const attempts = rows.filter((r) => r.mode === mode && r.i >= start && r.i < end);
      const completed = attempts.filter((r) => r.status === 200);
      return {
        mode,
        completed: completed.length,
        strict: completed.filter((r) => r.passed).length,
        compressed: completed.filter((r) => r.context?.after < r.context?.before).length,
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

if (hard || unseen) {
  const choices = [...answers.values()].filter((r) => r.mode === (unseen ? "learned" : "adaptive"));
  if (unseen) {
    const changed = choices.filter(
      (r) => r.context.mode !== answers.get(r.i + ":adaptive").context.mode,
    );
    console.log("Changed strategies", changed.length);
    // Secondary interpretation of two wording variants. Preserve the original labels.
    console.table(
      modes.map((mode) => {
        const selected = [...answers.values()].filter((r) => r.mode === mode);
        const reviewed = selected.filter(
          (r) =>
            r.passed ||
            (r.i === 11 && /^strawberry\.?$/i.test(r.answer)) ||
            (r.i === 27 && /^studio b\.?$/i.test(r.answer)),
        );
        return {
          mode,
          reviewed: reviewed.length,
          changedSubsetInput: sum(changed, (r) => answers.get(r.i + ":" + mode).attempt.inputTokens),
        };
      }),
    );
    console.table(
      changed.map((r) => ({
        case: r.i,
        model: r.model,
        selected: r.context.mode,
        baseline: answers.get(r.i + ":adaptive").context.mode,
        passed: r.passed,
        baselinePassed: answers.get(r.i + ":adaptive").passed,
      })),
    );
  }
  console.table(
    ["local", "semantic", "full"].map((mode) => {
      const group = choices.filter((r) => r.context.mode === mode);
      const baseline = group.map((r) => answers.get(r.i + ":full"));
      return {
        selected: mode,
        cases: group.length,
        strict: group.filter((r) => r.passed).length,
        fullStrict: baseline.filter((r) => r.passed).length,
        input: sum(group, (r) => r.attempt.inputTokens),
        fullInput: sum(baseline, (r) => r.attempt.inputTokens),
      };
    }),
  );
}
