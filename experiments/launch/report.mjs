import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { grade, hash } from "../../lab/workload.mjs";
import { cases, ids, body } from "./cases.mjs";
import { pairedStats } from "../semantic/statistics.mjs";
const load = (name) =>
  JSON.parse(
    readFileSync(
      process.argv.includes("--local")
        ? name + ".local.json"
        : "reports/launch/" + (name === "launch" ? "paired" : name) + ".json",
    ),
  );
const { plans, runs, balances } = load("launch");
const total = (rows, fn) => rows.reduce((s, r) => s + fn(r), 0);
const quantile = (values, q) => values.sort((a, b) => a - b)[Math.ceil(values.length * q) - 1];
const group = (i, id) => runs.filter((r) => r.i === i && r.id === id);
assert.equal(plans.length, cases.length);
for (const [i, p] of plans.entries()) {
  assert.equal(i, p.i);
  assert.equal(p.hash, hash(body(i, "auto")));
  assert.ok(ids.includes(p.first));
  for (const id of ids) {
    const series = group(i, id);
    assert.ok(series.length >= 1 && series.length <= 3);
    assert.ok(series.slice(0, -1).every((r) => r.status !== 200));
    assert.ok(series.at(-1).status === 200 || series.length === 3);
  }
}
for (const r of runs) {
  assert.ok(cases[r.i] && ids.includes(r.id) && balances[r.user]);
  assert.equal(r.debit, r.attempt?.costMicros ?? 0);
  if (r.attempt) assert.equal(r.attempt.model, r.id);
  if (r.status === 200) assert.equal(r.attempt.outcome, "success");
}
assert.equal(balances.length, 4);
for (const [user, b] of balances.entries()) {
  assert.equal(b.user, user);
  assert.equal(b.reserved, 0);
  assert.equal(
    b.spent,
    total(
      runs.filter((r) => r.user === user),
      (r) => r.debit,
    ),
  );
}
if (process.argv.includes("--replay")) {
  const { router } = await import("./pair.mjs");
  const { createGateway } = await import("../../lab/server.mjs");
  const { targets } = await import("./cases.mjs");
  const { once } = await import("node:events");
  const { model, pair } = await router();
  const server = createGateway({
    targets: targets.map((t) => ({ ...t, apiKeyEnv: undefined, baseURL: "http://127.0.0.1:1/v1" })),
    adaptive: { order: ids, pair, mode: "active" },
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    for (const p of plans) {
      const res = await fetch("http://127.0.0.1:" + server.address().port + "/v1/route", {
        method: "POST",
        body: JSON.stringify(body(p.i, "auto")),
      });
      assert.equal(res.status, 200);
      const route = await res.json();
      assert.equal(route.candidates[0], p.first);
      assert.equal(route.adaptive.reason, p.reason);
      assert.equal(route.adaptive.prediction?.decision ?? null, p.decision);
      assert.equal(route.profile.difficulty, p.difficulty);
    }
  } finally {
    await server.drain();
    await model.dispose();
  }
}
const correct = (r) => r.status === 200 && grade(cases[r.i], r.answer);
const policies = [...ids, "auto"];
const select = (policy, p) => group(p.i, policy === "auto" ? p.first : policy);
const both = plans.filter((p) => ids.every((id) => group(p.i, id)[0].status === 200));
console.log(
  "Paired cases",
  plans.length,
  "both valid on first request",
  both.length,
  "total attempts",
  runs.length,
);
console.table(
  policies.map((policy) => {
    const series = plans.map((p) => select(policy, p));
    const first = series.map((g) => g[0]),
      last = series.map((g) => g.at(-1));
    const clean = both.map((p) => select(policy, p)[0]);
    return {
      policy,
      valid: first.filter((r) => r.status === 200).length,
      firstPass: first.filter(correct).length,
      firstMicros: total(first, (r) => r.debit),
      p50: quantile(
        first.map((r) => r.ms),
        0.5,
      ),
      p95: quantile(
        first.map((r) => r.ms),
        0.95,
      ),
      cleanPass: clean.filter(correct).length,
      cleanMicros: total(clean, (r) => r.debit),
      afterRetry: last.filter(correct).length,
      allMicros: total(series.flat(), (r) => r.debit),
    };
  }),
);
for (const id of ids) {
  const diff = plans.map(
    (p) => Number(correct(select("auto", p)[0])) - Number(correct(select(id, p)[0])),
  );
  console.log(
    id,
    pairedStats(diff.filter((x) => x > 0).length, diff.filter((x) => x < 0).length, diff.length, 2),
  );
}
console.table(
  [...new Set(cases.map((c) => c.kind))].map((kind) => {
    const rows = plans.filter((p) => cases[p.i].kind === kind);
    return {
      kind,
      strong: rows.filter((p) => p.first === ids[1]).length,
      ...Object.fromEntries(
        policies.map((policy) => [policy, rows.filter((p) => correct(select(policy, p).at(-1))).length]),
      ),
    };
  }),
);
const burst = load("burst"),
  pool = load("pool"),
  remaining = load("remaining");
const checked = [...pool.runs, ...remaining.runs];
assert.deepEqual(
  checked.map((r) => r.i).sort((a, b) => a - b),
  [...cases.keys()],
);
for (const test of [pool, remaining]) {
  assert.equal(test.accounts, 200);
  assert.equal(test.maxSockets, 32);
  assert.ok(test.p50 <= test.p95 && test.p95 <= test.max);
}
assert.equal(burst.clients.length, 4);
assert.equal(
  total(burst.clients, (c) => c.joined + c.hits + 1),
  burst.burst.requests,
);
for (const c of [...burst.clients, ...checked]) {
  assert.equal(
    c.spent,
    total(c.attempts, (a) => a.costMicros),
  );
  if (c.status === 200) assert.ok(grade(cases[c.i], c.answer));
  else assert.ok(!c.answer && c.status === 503);
}
for (const r of checked) {
  assert.equal(r.first, r.attempts[0]?.model);
  assert.ok(r.attempts.length <= 2);
  assert.equal(r.status === 200, r.attempts.at(-1)?.outcome === "success");
}
console.log("Checked", {
  first: checked.filter((r) => r.attempts[0]?.outcome === "success").length,
  matchesPreview: checked.filter((r) => r.first === plans[r.i].first).length,
  fallback: checked.filter((r) => r.attempts.length === 2).length,
  recovered: checked.filter((r) => r.attempts.length === 2 && r.status === 200).length,
  withheld: checked.filter((r) => r.status !== 200).length,
  micros: total(checked, (r) => r.spent),
  p50: quantile(
    checked.map((r) => r.ms),
    0.5,
  ),
  p95: quantile(
    checked.map((r) => r.ms),
    0.95,
  ),
});
console.log(
  "Routing",
  burst.routing,
  "shared calls",
  burst.burst,
  "pooled p95",
  [pool.p95, remaining.p95],
  "verified",
  checked.filter((r) => r.status === 200).length,
  "of",
  checked.length,
);

const retest = load("retest").runs;
if (!process.argv.includes("--local")) {
  const sortedIds = (rows) => rows.map((r) => r.i).sort((a, b) => a - b);
  assert.deepEqual(sortedIds(retest), sortedIds(checked.filter((r) => r.status !== 200)));
}
for (const r of retest) {
  assert.equal(
    r.spent,
    total(r.attempts, (a) => a.costMicros),
  );
  assert.equal(r.first, r.attempts[0]?.model);
  if (r.status === 200) assert.ok(grade(cases[r.i], r.answer));
  else assert.ok(r.status === 503 && !r.answer);
}
console.log("Separate retest", {
  correct: retest.filter((r) => r.status === 200).length,
  recoveredByBackup: retest.filter((r) => r.attempts.length > 1 && r.status === 200).length,
  cases: retest.length,
  micros: total(retest, (r) => r.spent),
});
