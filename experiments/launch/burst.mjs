import { createGateway } from "../../lab/server.mjs";
import { router } from "./pair.mjs";
import { grade } from "../../lab/workload.mjs";
import { writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import assert from "node:assert/strict";
import { cases, ids, body, targets } from "./cases.mjs";
const { pair, model } = await router();
const users = Array.from({ length: 200 }, (_, i) => {
  const keyEnv = "SR_LOAD_" + i;
  process.env[keyEnv] = randomUUID();
  return { keyEnv, allow: ids, budgetMicros: 5000, cacheSeconds: 60 };
});
const server = createGateway({
  targets,
  clients: users,
  deadlineMs: 90000,
  maxConcurrent: 256,
  adaptive: { mode: "active", order: ids, pair },
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const endpoint = "http://127.0.0.1:" + server.address().port + "/v1/";
async function call(user, path, payload, cache = false) {
  let retries = 0;
  const start = performance.now();
  while (true) {
    try {
      const result = await onceConnected(user, path, payload, cache);
      return { ...result, retries, ms: Math.round(performance.now() - start) };
    } catch (err) {
      // Retry only TCP establishment failures. A dispatched POST is never repeated.
      if (err.cause?.syscall !== "connect" || err.cause?.code !== "ECONNRESET" || retries === 3)
        throw err;
      await new Promise((resolve) => setTimeout(resolve, 25 * ++retries + (user % 20)));
    }
  }
}
async function all(work) {
  const results = await Promise.allSettled(work);
  const failure = results.find((r) => r.status === "rejected");
  if (failure) throw failure.reason;
  return results.map((r) => r.value);
}
async function onceConnected(user, path, payload, cache) {
  const start = performance.now();
  const r = await fetch(endpoint + path, {
    method: payload ? "POST" : "GET",
    headers: {
      authorization: "Bearer " + process.env[users[user].keyEnv],
      ...(cache ? { "x-smartroute-cache": "use" } : {}),
    },
    body: JSON.stringify(payload),
  });
  const data = await r.json();
  return {
    status: r.status,
    data,
    trace: r.headers.get("x-trace-id"),
    cache: r.headers.get("x-smartroute-cache"),
    ms: Math.round(performance.now() - start),
  };
}
function timing(rows) {
  const times = rows.map((r) => r.ms).sort((a, b) => a - b);
  return {
    requests: times.length,
    connectionRetries: rows.reduce((n, r) => n + r.retries, 0),
    p50: times[99],
    p95: times[189],
    max: times.at(-1),
  };
}
try {
  const routing = await all(
    users.map(async (_, i) => {
      const request = body(i % 40, "auto");
      request.messages[1].content += " Case reference: example-" + i;
      const r = await call(i, "route", request);
      assert.equal(r.status, 200);
      assert.equal(r.data.strategy, "adaptive");
      assert.notEqual(r.data.adaptive.prediction?.decision, "unavailable");
      return r;
    }),
  );
  const tasks = [0, 5, 3, 8];
  const burst = await all(
    users.map(async (_, i) => {
      const user = i % 4;
      const r = await call(user, "chat/completions", body(tasks[user], "auto"), true);
      return {
        user,
        retries: r.retries,
        status: r.status,
        ms: r.ms,
        cache: r.cache,
        trace: r.trace,
        answer: r.data.choices?.[0].message.content ?? "",
      };
    }),
  );
  const clients = [];
  for (const [user, i] of tasks.entries()) {
    const group = burst.filter((r) => r.user === user);
    const leaders = group.filter((r) => r.cache === "miss");
    assert.equal(leaders.length, 1);
    const lead = leaders[0];
    const receipt = await call(user, "receipts/" + lead.trace);
    assert.equal(receipt.status, 200);
    assert.equal((await call((user + 1) % 4, "receipts/" + lead.trace)).status, 404);
    const budget = (await call(user, "budget")).data;
    assert.equal(budget.reservedMicros, 0);
    assert.equal(budget.spentMicros, receipt.data.spentMicros);
    assert.ok(group.every((r) => r.answer === lead.answer && r.status === lead.status));
    clients.push({
      user,
      i,
      answer: lead.answer,
      correct: grade(cases[i], lead.answer),
      status: lead.status,
      joined: group.filter((r) => r.cache === "joined").length,
      hits: group.filter((r) => r.cache === "hit").length,
      attempts: receipt.data.attempts,
      spent: budget.spentMicros,
    });
  }
  const result = { routing: timing(routing), burst: timing(burst), clients };
  console.log(result);
  writeFileSync("burst.local.json", JSON.stringify(result, null, 2) + "\n");
  assert.ok(clients.every((c) => c.status === 200));
} finally {
  await server.drain();
  await model.dispose();
}
