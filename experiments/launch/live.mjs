import { createGateway } from "../../lab/server.mjs";
import { router } from "./pair.mjs";
import { hash } from "../../lab/workload.mjs";
import { readFileSync, writeFileSync, renameSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import assert from "node:assert/strict";
import { cases, ids, body, targets } from "./cases.mjs";
const { model, pair } = await router();
const file = "launch.local.json",
  previous = process.argv.includes("--resume") ? JSON.parse(readFileSync(file)) : null;
const runs = previous?.runs ?? [];
const users = Array.from({ length: 4 }, (_, i) => {
  const keyEnv = "SR_BENCH_" + i;
  process.env[keyEnv] = randomUUID();
  return {
    keyEnv,
    allow: ids,
    budgetMicros: 100000 - runs.filter((r) => r.user === i).reduce((s, r) => s + r.debit, 0),
  };
});
const server = createGateway({
  targets,
  clients: users,
  deadlineMs: 90000,
  adaptive: { mode: "active", order: ids, pair },
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
async function request(user, path, payload) {
  const r = await fetch("http://127.0.0.1:" + server.address().port + "/v1/" + path, {
    method: payload ? "POST" : "GET",
    headers: { authorization: "Bearer " + process.env[users[user].keyEnv] },
    body: JSON.stringify(payload),
  });
  return { status: r.status, data: await r.json(), trace: r.headers.get("x-trace-id") };
}
try {
  const plans = [];
  for (const i of cases.keys()) {
    const { data, status } = await request(i % 4, "route", body(i, "auto"));
    assert.equal(status, 200);
    assert.equal(data.strategy, "adaptive");
    assert.notEqual(data.adaptive.prediction?.decision, "unavailable");
    plans.push({
      i,
      hash: hash(body(i, "auto")),
      first: data.candidates[0],
      difficulty: data.profile.difficulty,
      reason: data.adaptive.reason,
      decision: data.adaptive.prediction?.decision ?? null,
    });
  }
  if (previous) assert.deepEqual(previous.plans, plans);
  const save = (balances) => {
    writeFileSync(file + ".tmp", JSON.stringify({ plans, runs, balances }, null, 2) + "\n");
    renameSync(file + ".tmp", file);
  };
  save();
  const start = runs.length;
  const queue = cases
    .flatMap((_, i) => ids.map((_, j) => ({ i, id: ids[(i + j) % 2] })))
    .filter(
      ({ i, id }) =>
        !runs.some((r) => r.i === i && r.id === id && r.status === 200) &&
        runs.filter((r) => r.i === i && r.id === id).length < 3,
    );
  let active = 0;
  async function worker(user) {
    while (queue.length) {
      const { i, id } = queue.shift();
      for (let retry = runs.filter((r) => r.i === i && r.id === id).length; retry < 3; retry++) {
        const began = Date.now();
        active++;
        const result = await request(user, "chat/completions", body(i, id));
        const ms = Date.now() - began,
          overlap = active--;
        const receipt = await request(user, "receipts/" + result.trace);
        assert.equal(receipt.status, 200);
        assert.equal((await request((user + 1) % 4, "receipts/" + result.trace)).status, 404);
        const { attempts, spentMicros: debit } = receipt.data;
        assert.ok(attempts.length <= 1);
        const attempt = attempts[0];
        if (attempt) assert.equal(attempt.model, id);
        const answer = result.data.choices?.[0].message.content ?? "";
        runs.push({ user, i, id, status: result.status, answer, attempt, debit, began, ms, overlap });
        save();
        console.log(runs.length, i, id, result.status, attempt?.outcome);
        if (result.status === 200) break;
        if (result.status < 429) throw Error("Unexpected status " + result.status);
        if (retry === 2) break;
        await new Promise((resolve) =>
          setTimeout(resolve, attempt?.outcome === "http_429" ? 65000 : 15000),
        );
      }
    }
  }
  await Promise.all(users.map((_, i) => worker(i)));
  const balances = [];
  for (const user of users.keys()) {
    const { data: b } = await request(user, "budget");
    assert.equal(b.reservedMicros, 0);
    assert.equal(
      b.spentMicros,
      runs
        .slice(start)
        .filter((r) => r.user === user)
        .reduce((s, r) => s + r.debit, 0),
    );
    balances.push({ user, spent: 100000 - b.remainingMicros, reserved: b.reservedMicros });
  }
  // An exhausted pair is a scored failure. Never discard it from the denominator.
  save(balances);
  const successes = runs.filter((r) => r.status === 200).length;
  console.log("Usable responses", successes, "of", cases.length * 2);
  if (successes !== cases.length * 2) process.exitCode = 2;
} finally {
  await server.drain();
  await model.dispose();
}
