import { runCascade } from "../../dist/index.js";
import { usd } from "../workload.mjs";
import { generate } from "./provider.mjs";
import { gradeSQL, pair, normalize } from "./audit.mjs";
import { questions } from "./questions.mjs";

export async function live(id, invoke = generate) {
  if (!Number.isInteger(id) || id < 1 || id > questions.length)
    throw Error("Choose a question between 1 and " + questions.length);
  const result = await runCascade({
    candidates: pair,
    maxAttempts: 2,
    budgetMicros: 2000,
    reserveMicros: (m) => Math.ceil(usd(m, 512, 384) * 1e6),
    invoke: async (model) => {
      const r = await invoke(model, id);
      return {
        value: { id, sql: normalize(r.answer) },
        terminal: ["SAFETY", "BLOCKLIST", "PROHIBITED_CONTENT"].includes(r.finish),
        costMicros: Math.ceil(usd(model, r.input, r.output) * 1e6),
      };
    },
    verify: (q) => {
      const check = gradeSQL([q], true).sample[0];
      return { pass: check.passCheck, reason: check.reason };
    },
  });
  return {
    ...result,
    question: questions[id - 1],
    full: result.ok ? gradeSQL([result.value]).full[0] : null,
  };
}
