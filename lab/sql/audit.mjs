import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { runCascade } from "../../dist/index.js";
import { hash, usd } from "../workload.mjs";
import { schema, questions } from "./questions.mjs";

export const normalize = (answer) =>
  answer
    .trim()
    .replace(/^```(?:sql|sqlite)?\s*/i, "")
    .replace(/\s*```$/, "");
export const pair = ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite"];
export const fixture = new URL("../../fixtures/sql/responses.jsonl", import.meta.url);
export function gradeSQL(answers, sampleOnly = false) {
  const check = fileURLToPath(new URL("./verify.py", import.meta.url));
  return JSON.parse(
    execFileSync("python3", ["-I", check, ...(sampleOnly ? ["sample"] : [])], {
      input: JSON.stringify(answers),
      encoding: "utf8",
      timeout: 10000,
      maxBuffer: 1024 * 1024,
    }),
  );
}
export const parse = (file) => readFileSync(file, "utf8").trim().split(/\r?\n/).map(JSON.parse);
export async function audit(rows) {
  const byId = new Map();
  for (const r of rows) {
    if (!pair.includes(r.model)) continue;
    if (
      !Number.isInteger(r.id) ||
      r.id < 1 ||
      r.id > questions.length ||
      hash(schema + "\n" + questions[r.id - 1]) !== r.promptHash
    )
      throw Error("Question mismatch");
    if (
      ![r.ms, r.input, r.output].every((v) => Number.isSafeInteger(v) && v >= 0) ||
      r.input > 512 ||
      r.output > 384
    )
      throw Error("Invalid usage");
    const group = byId.get(r.id) ?? new Map();
    if (group.has(r.model)) throw Error("Duplicate answer");
    const sql = normalize(r.answer);
    group.set(r.model, {
      id: r.id,
      model: r.model,
      ms: r.ms,
      output: r.output,
      sql,
      finish: r.finish,
      costMicros: Math.ceil(usd(r.model, r.input, r.output) * 1e6),
    });
    byId.set(r.id, group);
  }
  const paired = [...byId.entries()].filter(([, g]) => g.size === pair.length).sort(([a], [b]) => a - b);
  if (!paired.length) throw Error("No paired observations");
  const answers = paired.flatMap(([, g]) => pair.map((m) => g.get(m)));
  const { sample, full } = gradeSQL(answers);
  const cases = [];
  for (const [index, [id, g]] of paired.entries()) {
    const offset = index * 2;
    // No full-history result is passed to the policy or its validator.
    const result = await runCascade({
      candidates: pair,
      budgetMicros: 2000,
      maxAttempts: 2,
      reserveMicros: (m) => Math.ceil(usd(m, 512, 384) * 1e6),
      invoke: async (m) => ({
        value: pair.indexOf(m),
        costMicros: g.get(m).costMicros,
        terminal: ["SAFETY", "BLOCKLIST", "PROHIBITED_CONTENT"].includes(g.get(m).finish),
      }),
      verify: (i) => ({ pass: sample[offset + i].passCheck, reason: sample[offset + i].reason }),
    });
    const attempts = pair.map((m, i) => ({
      ...g.get(m),
      sample: sample[offset + i],
      full: full[offset + i],
    }));
    cases.push({
      id,
      question: questions[id - 1],
      attempts,
      steps: result.steps,
      choice: result.ok ? result.value : null,
      costMicros: result.spentMicros,
      ms: attempts.slice(0, result.steps.length).reduce((s, a) => s + a.ms, 0),
    });
  }
  const policies = ["Lite 3.1", "Lite 3.5", "Verified"].map((name, i) => {
    const selected = cases.map((t) => t.attempts[i === 2 ? t.choice : i]);
    const correct = selected.filter((a) => a?.full.passCheck).length;
    const abstain = selected.filter((a) => !a).length;
    const costMicros = cases.reduce(
      (s, t) => s + (i === 2 ? t.costMicros : t.attempts[i].costMicros),
      0,
    );
    const elapsed = cases.map((t) => (i === 2 ? t.ms : t.attempts[i].ms)).sort((a, b) => a - b);
    return {
      name,
      correct,
      abstain,
      wrong: cases.length - correct - abstain,
      costMicros,
      perCorrect: correct ? costMicros / correct : null,
      p50: elapsed[Math.ceil(elapsed.length * 0.5) - 1],
    };
  });
  return {
    observations: rows.length,
    planned: questions.length,
    historyHash: hash(
      JSON.parse(readFileSync(new URL("../../fixtures/sql/history.json", import.meta.url), "utf8")),
    ),
    responsesHash: hash(rows),
    policies,
    cases,
  };
}
export async function run(args) {
  const [prefix = "sql-report"] = args;
  const report = await audit(parse(fixture));
  const { render } = await import("./viewer.mjs");
  writeFileSync(prefix + ".json", JSON.stringify(report, null, 2) + "\n");
  writeFileSync(prefix + ".html", render(report));
  console.table(report.policies);
  console.log(
    report.cases.length +
      " / " +
      report.planned +
      " paired questions · provider timings replayed · prices in microdollars",
  );
}
