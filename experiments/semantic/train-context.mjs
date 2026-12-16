// Re-grade archived Gemini outputs using the same named check as the gateway.
// Only direct runs of a strategy count. Abstentions are not extra full votes.
import { readFileSync } from "node:fs";
import { contextLearner } from "../../lab/context-learning.mjs";
import { strategy } from "../../lab/strategy.mjs";
import { eligibleTurns } from "../../lab/select.mjs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
export const models = ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite"];
export const fingerprint = (messages) =>
  createHash("sha256").update(JSON.stringify(messages)).digest("hex");
export async function train(includeLearned = false) {
  const learner = contextLearner({ check: "answerKey", mode: "active" }, models);
  const seen = new Set(),
    questions = new Set();
  for (const [file, suite] of [
    ["semantic", "conversations"],
    ["adaptive", "hard"],
    ...(includeLearned ? [["learned", "unseen"]] : []),
  ]) {
    const data = JSON.parse(
      readFileSync(new URL("../../reports/" + file + ".json", import.meta.url), "utf8"),
    );
    assert.deepEqual(data.models, models);
    const { scenarios, history } = await import("./" + suite + ".mjs");
    for (const i of scenarios.keys()) {
      const messages = history(i);
      const id = fingerprint(messages);
      assert.ok(!seen.has(id));
      seen.add(id);
      const question = messages.at(-1).content;
      questions.add(question.trim().toLowerCase());
      const turns = eligibleTurns(messages.slice(1, -1), question);
      if (!turns) continue;
      const group = strategy(turns, question, messages, { embed: true }).reason;
      for (const mode of ["full", "local", "semantic"]) {
        const rows = data.rows.filter((r) => r.i === i && r.mode === mode && r.status === 200);
        assert.equal(rows.length, 1);
        const [r] = rows;
        assert.equal(r.model, models[i % 2]);
        assert.equal(r.attempt.outcome, "success");
        if (mode !== "full" && r.context.mode !== mode) continue;
        const passed =
          r.answer.trim().toLowerCase().replace(/\.$/, "") === scenarios[i][2].toLowerCase();
        assert.equal(passed, r.passed);
        learner.record({
          model: r.model,
          group,
          applied: mode,
          payload: messages,
          passed,
          saving: mode === "full" ? 0 : 1 - r.context.after / r.context.before,
        });
      }
    }
  }
  return { seed: learner.snapshot(), seen, questions };
}

export async function verifySplit(scenarios, history) {
  const { seed, seen, questions } = await train();
  assert.equal(seen.size, 76);
  assert.deepEqual(
    seed,
    JSON.parse(readFileSync(new URL("../../reports/context-training.json", import.meta.url), "utf8")),
  );
  for (const i of scenarios.keys()) {
    const id = fingerprint(history(i)),
      question = scenarios[i][1].trim().toLowerCase();
    assert.ok(!seen.has(id) && !questions.has(question), "Repeated test conversation or question");
    seen.add(id);
    questions.add(question);
  }
  return seed;
}
