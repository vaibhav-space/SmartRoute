// Live fixed-input Gemini experiment. Only generated support histories leave this machine.
import { createGateway } from "smartroute/gateway";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync, writeFileSync } from "node:fs";
import { cases, history } from "./histories.mjs";
import assert from "node:assert/strict";
const token = (process.env.CONTEXT_CLIENT = randomUUID());
const targets = [
  ["gemini-3.1-flash-lite", 0.25, 1.5],
  ["gemini-3.5-flash-lite", 0.3, 2.5],
].map(([model, inputPrice, outputPrice]) => ({
  id: model,
  model,
  inputPrice,
  outputPrice,
  maxOutputTokens: 512,
  contextWindow: 32768,
  apiKeyEnv: "GEMINI_API_KEY",
  baseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
}));
const [writer, dest] = targets.map((t) => t.id);
const prior = process.argv[2] ? JSON.parse(readFileSync(process.argv[2], "utf8")) : undefined;
const rows = prior?.rows ?? [];
const limit = 2000000;
if (prior) {
  assert.equal(prior.writer, writer);
  assert.equal(prior.dest, dest);
  assert.equal(prior.budget?.reservedMicros, 0, "Resume requires a completed budget snapshot");
  assert.equal(
    prior.budget.spentMicros,
    rows.reduce((n, r) => n + r.costMicros, 0),
  );
  assert.ok(prior.budget.spentMicros < limit);
}
const server = createGateway({
  targets,
  clients: [
    {
      keyEnv: "CONTEXT_CLIENT",
      allow: [writer, dest],
      budgetMicros: limit - (prior?.budget.spentMicros ?? 0),
    },
  ],
  context: { targets: [dest], summarizer: writer, keepTurns: 1, maxSummaryTokens: 56 },

  deadlineMs: 60000,
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const url = "http://127.0.0.1:" + server.address().port + "/v1/";
async function request(path, body) {
  const r = await fetch(url + path, {
    method: body ? "POST" : "GET",
    headers: {
      authorization: "Bearer " + token,
    },
    body: JSON.stringify(body),
  });
  return { status: r.status, data: await r.json(), trace: r.headers.get("x-trace-id") };
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let pauseUntil = 0;

const modes = ["full", "local", "auto", "manual"];
let next = 0;
async function worker() {
  while (next < cases.length * 4) {
    const idx = next++,
      i = Math.floor(idx / 4),
      mode = modes[(idx + i) % 4];
    if (rows.some((r) => r.i === i && r.mode === mode && r.status === 200)) continue;
    const [facts, , expected] = cases[i];
    const body = {
      model: dest,
      messages: history(i),
      temperature: 0,
      max_tokens: 96,
      smartroute_context: mode === "manual" ? { mode, summary: facts.replaceAll("|", " ") } : { mode },
    };
    for (let retry = 0; retry < 3; retry++) {
      while (Date.now() < pauseUntil) await wait(pauseUntil - Date.now());
      const res = await request("chat/completions", body);
      const r = res.trace ? (await request("receipts/" + res.trace)).data : {};
      const c = r.context?.[dest];
      const answer = res.data.choices?.[0]?.message?.content?.trim() ?? "";
      const row = {
        i,
        mode,
        status: res.status,
        answer,
        passed: res.status === 200 && answer.toLowerCase().replace(/\.$/, "") === expected.toLowerCase(),
        ms: r.ms,
        context: c,
        attempts: r.attempts,
        costMicros: r.spentMicros ?? 0,
      };
      rows.push(row);
      writeFileSync("selection.local.json", JSON.stringify({ writer, dest, rows }));
      console.log(rows.length, i, mode, res.status, c?.reason ?? c?.mode, row.passed);
      if (res.status !== 429 && res.status < 500) break;
      pauseUntil =
        Date.now() + (row.attempts?.[0]?.outcome === "http_429" ? 60000 : 10000) * (retry + 1);
    }
  }
}
try {
  await Promise.all(Array.from({ length: 2 }, worker));
  const { data: budget } = await request("budget");
  for (const key of ["attempts", "spentMicros", "unknownUsage", "overruns"])
    budget[key] += prior?.budget?.[key] ?? 0;
  budget.limitMicros = limit;
  budget.remainingMicros = budget.limitMicros - budget.spentMicros;
  writeFileSync(
    "selection.local.json",
    JSON.stringify({ recorded: new Date().toISOString(), writer, dest, rows, budget }, null, 2) + "\n",
  );
  assert.equal(budget.reservedMicros, 0);
  assert.equal(
    rows.reduce((sum, r) => sum + r.costMicros, 0),
    budget.spentMicros,
  );
} finally {
  await server.drain();
}
