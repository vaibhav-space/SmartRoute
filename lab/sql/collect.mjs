import { generate } from "./provider.mjs";
import { readFileSync, appendFileSync, existsSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { schema, questions } from "./questions.mjs";
import { hash, usd } from "../workload.mjs";
const key = process.env.GEMINI_API_KEY;
if (!key) throw Error("Set GEMINI_API_KEY");
const file = "fixtures/sql/trial.local.jsonl";
const saved = existsSync(file)
  ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse)
  : [];
const models = ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite"];
const limit = 384;
const reserve = questions.length * models.reduce((s, m) => s + usd(m, 512, limit), 0);
if (reserve > 0.08) throw Error("Preflight estimate above $0.08");
console.log({ reserve });
const blocked = new Set();
for (const [i, q] of questions.entries()) {
  const batchStart = performance.now();
  const prompt = schema + "\n" + q;
  if (Buffer.byteLength(prompt) > 510) throw Error("oversize input");
  const pending = models.filter(
    (m) =>
      (!process.argv[2] || process.argv[2] === m) &&
      !blocked.has(m) &&
      !saved.some((r) => r.model === m && r.promptHash === hash(prompt)),
  );
  if (!pending.length) continue;
  for (const model of i % 2 ? pending.reverse() : pending) {
    try {
      const row = await generate(model, i + 1);
      appendFileSync(file, JSON.stringify(row) + "\n");
      console.log(row.id, model, row.finish, row.output);
      if (row.output > limit || row.input > 512) blocked.add(model);
    } catch (err) {
      console.log(err.message.startsWith("Gemini HTTP") ? err.message : err.name);
      blocked.add(model);
      console.log(model, "incomplete");
    }
  }
  if (blocked.size === models.length) break;
  if (i + 1 < questions.length) await delay(Math.max(0, 14000 - (performance.now() - batchStart)));
}
