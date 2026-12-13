import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { gateway, mock } from "../lab/gateway.mjs";
import { simulated, replay } from "../lab/replay.mjs";
import { render } from "../lab/viewer.mjs";
import { CircuitBreaker } from "../dist/index.js";
import { models } from "../lab/workload.mjs";
const rows = simulated();
test("deterministic replay, input validation and independent grading", () => {
  const a = replay(rows);
  assert.deepEqual(a, replay(rows));
  assert.equal(a.traces.length, 100);
  assert.equal(a.stats[0].passed, 80);
  assert.equal(replay(rows.slice(1)).paired, 199);
  assert.throws(() => replay([...rows, rows[0]]), /Duplicate/);
  assert.throws(() => replay([{ ...rows[0], split: "test" }, ...rows.slice(1)]), /leakage/);
  assert.throws(() => replay(rows, { floor: 2 }));
  assert.equal(replay(rows.map((r) => ({ ...r, pass: true, answer: "{}" }))).stats[0].passed, 0);
  assert.ok(!render({ ...a, source: "</script><img>" }).includes("</script><img>"));
});
test("held-out answers cannot change policy choices", () => {
  const changed = rows.map((r) => (r.split === "test" ? { ...r, answer: "{}" } : r));
  const choices = (x) => replay(x).traces.map((t) => t.choices);
  assert.deepEqual(choices(rows), choices(changed));
});
async function setup(t, opts) {
  const server = gateway(opts);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const base = "http://127.0.0.1:" + server.address().port;
  const ask = (extra = {}, signal) =>
    fetch(base + "/v1/chat/completions", {
      method: "POST",
      signal,
      body: JSON.stringify({
        messages: [{ role: "user", content: "private marker" }],
        response_format: { type: "json_object" },
        ...extra,
      }),
    });
  return { ask, base };
}
for (const fault of ["invalid", "429", "timeout", "outage", "refusal", "none"]) {
  test("HTTP " + fault, async (t) => {
    const traces = [];
    const { ask, base } = await setup(t, {
      send: mock(fault),
      deadline: 300,
      onTrace: (r) => traces.push(r),
    });
    const r = await ask();
    assert.equal(r.status, fault === "outage" ? 503 : 200);
    const spans = traces[0].resourceSpans[0].scopeSpans[0].spans;
    assert.equal(spans.length, ["refusal", "none"].includes(fault) ? 1 : 2);
    assert.equal(spans[0].traceId, r.headers.get("x-trace-id"));
    if (spans.length === 2)
      assert.notEqual(
        spans[0].attributes[0].value.stringValue,
        spans[1].attributes[0].value.stringValue,
      );
    assert.ok(!JSON.stringify(traces).includes("private marker"));
    assert.match(await (await fetch(base + "/metrics")).text(), /smartroute_requests_total 1/);
  });
}
test("no dispatch with open circuits, unsupported tools or streams", async (t) => {
  const breaker = new CircuitBreaker({ failureThreshold: 1 });
  models.forEach((m) => breaker.recordFailure(m));
  let calls = 0;
  const { ask } = await setup(t, { breaker, send: () => calls++ });
  assert.equal((await (await ask()).json()).error.code, "no_eligible_model");
  for (const bad of [{ tools: [] }, { stream: true }, { messages: [] }])
    assert.equal((await ask(bad)).status, 400);
  assert.equal(calls, 0);
});
test("client cancellation aborts active upstream and prevents retries", async (t) => {
  const controller = new AbortController();
  let calls = 0,
    aborted = false;
  const { ask } = await setup(t, {
    send: async (m, b, signal) => {
      calls++;
      controller.abort();
      signal.addEventListener("abort", () => {
        aborted = true;
      });
      await delay(2000, null, { signal });
    },
  });
  await assert.rejects(ask({}, controller.signal));
  for (let i = 0; i < 50 && !aborted; i++) await delay(10);
  assert.ok(aborted);
  assert.equal(calls, 1);
});
test("a retry-after exceeding deadline stops the chain", async (t) => {
  let calls = 0;
  const { ask } = await setup(t, {
    send: () => {
      calls++;
      return new Response(null, { status: 429, headers: { "retry-after": "120" } });
    },
  });
  assert.equal((await ask()).status, 503);
  assert.equal(calls, 1);
});
test("public pilot can be regraded from recorded token counts and raw answers", async () => {
  const { readFileSync } = await import("node:fs");
  const { grade, hash, usd, instruction, task } = await import("../lab/workload.mjs");
  const observed = readFileSync(new URL("../fixtures/gemini.jsonl", import.meta.url), "utf8")
    .trim()
    .split("\n")
    .map(JSON.parse);
  for (const r of observed) {
    const source = task(Number(r.id.slice(3)) - 1);
    assert.deepEqual(source.expected, r.expected);
    assert.equal(hash(instruction + "\n" + source.prompt), r.promptHash);
    assert.equal(r.pass, grade(source, r.answer));
    assert.equal(r.usd, usd(r.model, r.input, r.output));
  }
  const full = replay(observed);
  assert.equal(full.available, 30);
  assert.equal(full.paired, 21);
  assert.deepEqual(
    full.stats.map((s) => s.passed),
    [6, 9, 8, 8],
  );
});
