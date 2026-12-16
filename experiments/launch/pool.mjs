import { createGateway } from "../../lab/server.mjs";
import { router } from "./pair.mjs";
import { grade } from "../../lab/workload.mjs";
import { writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { Agent, request } from "node:http";
import assert from "node:assert/strict";
import { cases, ids, body, targets } from "./cases.mjs";
const { pair, model } = await router();
const retest = process.argv.includes("--retest");
const clients = Array.from({ length: 200 }, (_, i) => {
  const keyEnv = "SR_POOL_" + i;
  process.env[keyEnv] = randomUUID();
  return { keyEnv, allow: ids, budgetMicros: 5000 };
});
const checks = Object.fromEntries(
  cases.map((c, i) => ["case" + i, ({ message }) => (grade(c, message.content) ? "accept" : "retry")]),
);
const server = createGateway({
  targets,
  clients,
  deadlineMs: 90000,
  checks,
  adaptive: { mode: "active", order: ids, pair, verifiedFallback: retest },
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const agent = new Agent({ keepAlive: true, maxSockets: 32 });
function call(user, path, payload, check) {
  const start = performance.now();
  return new Promise((resolve, reject) => {
    const req = request(
      {
        agent,
        host: "127.0.0.1",
        port: server.address().port,
        path: "/v1/" + path,
        method: payload ? "POST" : "GET",
        headers: {
          authorization: "Bearer " + process.env[clients[user].keyEnv],
          ...(check ? { "x-smartroute-check": check } : {}),
        },
      },
      (res) => {
        let result = "";
        res.setEncoding("utf8");
        res.on("data", (chunk) => (result += chunk));
        res.on("error", reject);
        res.on("end", () => {
          try {
            resolve({
              status: res.statusCode,
              data: JSON.parse(result),
              trace: res.headers["x-trace-id"],
              ms: Math.round(performance.now() - start),
            });
          } catch (e) {
            reject(e);
          }
        });
      },
    );
    req.on("error", reject);
    req.end(JSON.stringify(payload));
  });
}
try {
  const previews = await Promise.all(
    clients.map((_, i) => {
      const req = body(i % 40, "auto");
      req.messages[1].content += " Case reference: example-" + i;
      return call(i, "route", req);
    }),
  );
  assert.ok(
    previews.every(
      (r) =>
        r.status === 200 &&
        r.data.strategy === "adaptive" &&
        r.data.adaptive.prediction?.decision !== "unavailable",
    ),
  );
  const times = previews.map((r) => r.ms).sort((a, b) => a - b);
  const runs = [];
  const extended = process.argv.includes("--remaining");
  const file = retest ? "retest.local.json" : extended ? "remaining.local.json" : "pool.local.json";
  const batches = retest
    ? [
        [8, 14, 19, 24],
        [26, 29, 34, 39],
      ]
    : (extended ? [5, 10, 15, 20, 30, 35] : [0, 25]).map((offset) =>
        Array.from({ length: 5 }, (_, j) => offset + j),
      );
  const result = {
    accounts: clients.length,
    maxSockets: agent.maxSockets,
    p50: times[99],
    p95: times[189],
    max: times.at(-1),
    runs,
  };
  const save = () => writeFileSync(file, JSON.stringify(result, null, 2) + "\n");
  for (const batch of batches) {
    await Promise.all(
      batch.map(async (i) => {
        const r = await call(i, "chat/completions", body(i, "auto"), "case" + i);
        const receipt = (await call(i, "receipts/" + r.trace)).data;
        const budget = (await call(i, "budget")).data;
        assert.equal(budget.reservedMicros, 0);
        assert.equal(budget.spentMicros, receipt.spentMicros);
        assert.equal((await call(i + 1, "receipts/" + r.trace)).status, 404);
        const answer = r.data.choices?.[0]?.message.content ?? "";
        if (r.status === 200) assert.ok(grade(cases[i], answer));
        else
          assert.ok(
            r.status === 503 &&
              ["no_verified_answer", "attempts_exhausted", "no_eligible_model"].includes(
                r.data.error?.code,
              ),
          );
        if (receipt.adaptive) assert.equal(receipt.attempts[0].model, receipt.adaptive.suggested[0]);
        runs.push({
          i,
          status: r.status,
          answer,
          ms: r.ms,
          first: receipt.attempts[0]?.model,
          error: r.data.error?.code,
          attempts: receipt.attempts,
          spent: receipt.spentMicros,
        });
        console.log(i, r.status, receipt.attempts.length);
        save();
      }),
    );
  }
  console.log(result);
} finally {
  agent.destroy();
  await server.drain();
  await model.dispose();
}
