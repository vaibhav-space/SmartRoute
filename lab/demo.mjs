// Local tool execution happens once, after the gateway finishes model retries.
import { gateway, mock } from "./gateway.mjs";
import { instruction, task, grade, models } from "./workload.mjs";
import { select, fit } from "./policy.mjs";
import { readFileSync } from "node:fs";
import { once } from "node:events";
import { CircuitBreaker } from "../dist/index.js";
import assert from "node:assert/strict";

const training = readFileSync(new URL("../fixtures/gemini.jsonl", import.meta.url), "utf8")
  .trim()
  .split("\n")
  .map(JSON.parse);
const policy = fit(
  training.map((r) => ({ ...r, pass: grade(r, r.answer) })),
  models,
);
const example = task(6);
const content = instruction + "\n" + example.prompt;
const primary = policy(example.kind, select(content).decision.candidates).model;
const orders = new Map([["AB-102", { status: "In transit", carrier: "Northwind" }]]);
const breaker = new CircuitBreaker({ failureThreshold: 1 });
const events = [];
const server = gateway({
  policy,
  breaker,
  send: (model, ...args) =>
    model === primary ? new Response(null, { status: 429 }) : mock()(model, ...args),
  onTrace: (t) =>
    events.push(
      t.resourceSpans[0].scopeSpans[0].spans.map((s) =>
        s.attributes.map((a) => a.value.stringValue).join(" / "),
      ),
    ),
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const endpoint = "http://127.0.0.1:" + server.address().port + "/v1/chat/completions";
const request = () =>
  fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json", "x-task-kind": example.kind },
    body: JSON.stringify({
      messages: [{ role: "user", content }],
      response_format: { type: "json_object" },
    }),
  });
try {
  console.log("Local simulation · fitted from recorded training answers\n", example.prompt);
  const first = await request();
  const text = (await first.json()).choices[0].message.content;
  assert.ok(grade(example, text));
  assert.equal(first.headers.get("x-attempts"), "2");
  console.log("1. Recover", events[0]);
  const call = JSON.parse(text);
  assert.equal(call.action, "track");
  assert.ok(orders.has(call.value));
  console.log("2. Execute read-only tracking lookup", call.value, orders.get(call.value));
  const second = await request();
  assert.equal(second.headers.get("x-attempts"), "1");
  await second.text();
  console.log("3. Skip open circuit", events[1]);
  models.forEach((m) => breaker.recordFailure(m));
  const last = await request();
  assert.equal(last.status, 503);
  assert.equal(events[2].length, 0);
  console.log("4. Total outage", last.status, await last.json());
} finally {
  server.close();
}
