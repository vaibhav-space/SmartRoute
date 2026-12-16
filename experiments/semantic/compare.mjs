import { createGateway } from "../../lab/server.mjs";
import { localEncoder } from "./context.mjs";
const unseen = process.argv[2] === "--unseen";
const hard = process.argv[2] === "--hard";
const { scenarios, history } = await import(
  unseen ? "./unseen.mjs" : hard ? "./hard.mjs" : "./conversations.mjs"
);
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import assert from "node:assert/strict";
const token = (process.env.SEMANTIC_CLIENT = randomUUID());
const models = ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite"];
const targets = models.map((model, i) => ({
  id: model,
  model,
  inputPrice: i ? 0.3 : 0.25,
  outputPrice: i ? 2.5 : 1.5,
  maxOutputTokens: 512,
  contextWindow: 32768,
  apiKeyEnv: "GEMINI_API_KEY",
  baseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
}));
const modes = ["full", "local", "semantic"];
if (hard || unseen) modes.push("adaptive");
let contextLearning;
const suite = unseen ? "unseen" : hard ? "hard" : "semantic";
if (unseen) {
  modes.push("learned");
  const { verifySplit } = await import("./train-context.mjs");
  const seed = await verifySplit(scenarios, history);
  contextLearning = { mode: "frozen", check: seed.check, seed, minimum: 5 };
}
const resume = process.argv[hard || unseen ? 3 : 2];
const prior = resume ? JSON.parse(readFileSync(resume, "utf8")) : undefined;
if (prior) {
  assert.deepEqual(prior.models, models);
  assert.equal(prior.suite ?? "semantic", suite);
}
const rows = prior?.rows ?? [];
const total = () => rows.reduce((s, r) => s + r.debit, 0);
const previous = total();
const file = unseen ? "learned.local.json" : hard ? "adaptive.local.json" : "semantic.local.json";
const embed = await localEncoder();
const server = createGateway({
  targets,
  context: { targets: models, keepTurns: 1, embed },
  deadlineMs: 45000,
  clients: [
    { keyEnv: "SEMANTIC_CLIENT", allow: models, contextLearning, budgetMicros: 1000000 - previous },
  ],
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
async function request(path, body) {
  const response = await fetch("http://127.0.0.1:" + server.address().port + "/v1/" + path, {
    method: body ? "POST" : "GET",
    headers: { authorization: "Bearer " + token },
    body: JSON.stringify(body),
  });
  return {
    status: response.status,
    trace: response.headers.get("x-trace-id"),
    data: await response.json(),
  };
}
function save(budget) {
  writeFileSync(
    file + ".tmp",
    JSON.stringify({ suite: suite, recorded: new Date().toISOString(), models, rows, budget }, null, 2) +
      "\n",
  );
  renameSync(file + ".tmp", file);
}
async function worker(m) {
  const model = models[m];
  let consecutive = 0;
  for (let i = m; i < scenarios.length; i += 2) {
    for (let j = 0; j < modes.length; j++) {
      const mode = modes[(i + j) % modes.length];
      if (rows.some((r) => r.i === i && r.mode === mode && r.status === 200)) continue;
      for (let retry = 0; retry < 3; retry++) {
        const { trace, status, data } = await request("chat/completions", {
          model,
          messages: history(i),
          smartroute_context: { mode },
          temperature: 0,
          max_tokens: 64,
        });
        const receipt = trace ? (await request("receipts/" + trace)).data : {};
        const answer = data.choices?.[0]?.message?.content?.trim() ?? "";
        const passed =
          status === 200 && answer.toLowerCase().replace(/\.$/, "") === scenarios[i][2].toLowerCase();
        const attempt = receipt.attempts?.[0];
        rows.push({
          i,
          mode,
          model,
          status,
          passed,
          answer,
          attempt,
          context: receipt.context?.[model],
          ms: receipt.ms,
          debit: receipt.spentMicros ?? 0,
        });
        save();
        console.log(
          rows.length,
          i,
          mode,
          status,
          attempt?.outcome,
          receipt.context?.[model]?.reason ?? "-",
          passed,
        );
        if (status === 200) {
          consecutive = 0;
          break;
        }
        if (++consecutive >= 5 || status < 429) return;
        await new Promise((resolve) =>
          setTimeout(resolve, (attempt?.outcome === "http_429" ? 60000 : 10000) * (retry + 1)),
        );
      }
    }
  }
}
try {
  await Promise.all(models.map((_, i) => worker(i)));
  const { data: budget } = await request("budget");
  assert.equal(budget.reservedMicros, 0);
  assert.equal(budget.spentMicros + previous, total());
  if (unseen) assert.deepEqual((await request("context-outcomes")).data, contextLearning.seed);
  save({ ...budget, previous });
  assert.equal(rows.filter((r) => r.status === 200).length, scenarios.length * modes.length);
} finally {
  await server.drain();
}
