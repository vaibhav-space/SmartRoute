import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import assert from "node:assert/strict";
import { gateway } from "../../lab/gateway.mjs";
import { providers } from "../../lab/targets.mjs";

import { targets, experiment, digest, settings } from "./paired.mjs";
import { localEncoder } from "./context.mjs";
const control = process.argv.includes("--control");
const suite = control || process.argv.includes("--evidence") ? "evidence" : "balanced";
const { history, manifest, frozen } = experiment(suite);
const file = (control ? "extract" : suite) + ".local.json";
const embed = await localEncoder(),
  rows = await manifest(embed, undefined, control);
const resume = process.argv.slice(2).find((arg) => !arg.startsWith("--"));
const prior = resume ? JSON.parse(readFileSync(resume, "utf8")) : null;
if (prior) assert.deepEqual(prior.rows, rows);
const runs = prior?.runs ?? [],
  previous = runs.reduce((s, r) => s + r.debit, 0);
const token = (process.env.COMPARE_CLIENT = randomUUID());
const config = await frozen();
const cfg = providers({
  targets,
  context: { targets: targets.map((t) => t.id), embed, keepTurns: 1, grounding: !control },
  clients: [
    {
      keyEnv: "COMPARE_CLIENT",
      allow: targets.map((t) => t.id),
      budgetMicros: 1000000 - previous,
      contextLearning: config,
    },
  ],
});
const active = new Map();
const server = gateway({
  ...cfg,
  deadline: 45000,
  send: (model, body, signal, index) => {
    const expected = active.get(model);
    expected.sent = digest(model, body);
    assert.equal(expected.sent, expected.hash);
    return cfg.send(model, body, signal, index);
  },
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
async function request(path, body) {
  const res = await fetch("http://127.0.0.1:" + server.address().port + "/v1/" + path, {
    headers: { authorization: "Bearer " + token },
    method: body ? "POST" : "GET",
    body: JSON.stringify(body),
  });
  return { trace: res.headers.get("x-trace-id"), status: res.status, data: await res.json() };
}
function save(budget) {
  writeFileSync(
    file + ".tmp",
    JSON.stringify(
      { suite, control, recorded: new Date().toISOString(), settings, rows, runs, budget },
      null,
      2,
    ) + "\n",
  );
  renameSync(file + ".tmp", file);
}
// Rotate which mode dispatches each shared request. Never repeat a completed answer.
const tasks = new Map();
for (const row of rows) {
  if (!tasks.has(row.hash)) tasks.set(row.hash, []);
  tasks.get(row.hash).push(row);
}
async function worker({ id: model }) {
  let failures = 0;
  for (const group of tasks.values()) {
    const { hash, i, mode } = group[group[0].i % group.length];
    if (model !== group[0].model || runs.some((r) => r.hash === hash && r.status === 200)) continue;
    for (let retry = 0; retry < 3; retry++) {
      const expected = { hash };
      active.set(model, expected);
      const { trace, status, data } = await request("chat/completions", {
        model,
        messages: history(i),
        temperature: 0,
        max_tokens: 64,
        smartroute_context: { mode },
      });
      const receipt = trace ? (await request("receipts/" + trace)).data : {};
      const attempt = receipt.attempts?.[0];
      if (expected.sent) assert.equal(expected.sent, hash);
      if (status === 200) assert.equal(expected.sent, hash);
      runs.push({
        i,
        model,
        hash,
        mode,
        status,
        answer: data.choices?.[0]?.message?.content?.trim() ?? "",
        attempt,
        ms: receipt.ms,
        debit: receipt.spentMicros ?? 0,
      });
      save();
      console.log(runs.length, tasks.size, i, mode, status, attempt?.outcome);
      if (status === 200) {
        failures = 0;
        break;
      }
      if (++failures >= 5 || status < 429) return;
      await new Promise((resolve) =>
        setTimeout(resolve, (attempt?.outcome === "http_429" ? 60000 : 10000) * (retry + 1)),
      );
    }
  }
}
try {
  await Promise.all(targets.map(worker));
  const { data: budget } = await request("budget");
  assert.equal(budget.reservedMicros, 0);
  assert.equal(
    budget.spentMicros + previous,
    runs.reduce((s, r) => s + r.debit, 0),
  );
  assert.deepEqual((await request("context-outcomes")).data, config.seed);
  save({ ...budget, previous });
  assert.equal(runs.filter((r) => r.status === 200).length, tasks.size);
} finally {
  await server.drain();
}
