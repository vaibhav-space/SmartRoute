import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import OpenAI from "openai";
import { gateway, mock } from "../lab/gateway.mjs";
import { providers } from "../lab/targets.mjs";

const messages = [{ role: "user", content: "Tell me a joke" }];
async function listen(t, server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return "http://127.0.0.1:" + server.address().port + "/v1";
}
async function setup(t, opts) {
  const baseURL = await listen(t, gateway(opts));
  const client = new OpenAI({ baseURL, apiKey: "local-client", maxRetries: 0 });
  const ask = (body = {}, headers = {}, path = "/chat/completions") =>
    fetch(baseURL + path, {
      method: "POST",
      headers,
      body: JSON.stringify({ messages, model: "auto", ...body }),
    });
  return { client, ask };
}
const meta = {
  id: "desk",
  model: "local-v2",
  baseURL: "http://127.0.0.1:11434/v1",
  inputPrice: 0,
  outputPrice: 0,
  contextWindow: 4096,
  maxOutputTokens: 512,
};
const remote = {
  ...meta,
  id: "cloud",
  baseURL: "https://example.org/v1",
  inputPrice: 1,
  outputPrice: 2,
  json: true,
};
test("preview explains exclusions and never contacts a provider", async (t) => {
  let calls = 0;
  const { client, ask } = await setup(t, {
    ...providers({ targets: [remote, meta] }),
    send: () => calls++,
  });
  const ids = (await client.models.list()).data.map((m) => m.id);
  assert.deepEqual(ids, ["auto", "eco", "local", "cloud", "desk"]);
  const r = await (await ask({ model: "eco" }, { "x-smartroute-max-usd": "0" }, "/route")).json();
  assert.deepEqual(r.candidates, ["desk"]);
  assert.equal(r.rejected.cloud, "budget");
  assert.ok(!JSON.stringify(r).includes("joke"));
  assert.equal((await ask({ model: "unknown" })).status, 404);
  assert.equal((await ask({ model: "cloud" }, { "x-smartroute-scope": "local" })).status, 503);
  assert.equal(calls, 0);
});
test("a local-only outage cannot dispatch to the cloud", async (t) => {
  const calls = [];
  const { ask } = await setup(t, {
    ...providers({ targets: [meta, remote] }),
    send: (m) => {
      calls.push(m);
      return new Response(null, { status: 503 });
    },
  });
  assert.equal((await ask({ model: "local" })).status, 503);
  assert.deepEqual(calls, ["desk"]);
});
test("provider credentials stay scoped to the selected endpoint", async (t) => {
  const seen = [];
  const baseURL = await listen(
    t,
    createServer(async (req, res) => {
      let text = "";
      for await (const s of req) text += s;
      seen.push([req.url, req.headers.authorization, JSON.parse(text)]);
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(await (await mock()("local-v2", JSON.parse(text))).json()));
    }),
  );
  const { client } = await setup(
    t,
    providers({ targets: [{ ...meta, baseURL, apiKeyEnv: "DESK" }] }, { DESK: "target-only" }),
  );
  const { response } = await client.chat.completions
    .create({ model: "desk", messages, max_tokens: 250, temperature: 0 })
    .withResponse();
  assert.equal(response.headers.get("x-smartroute-model"), "desk");
  assert.deepEqual(seen, [
    [
      "/v1/chat/completions",
      "Bearer target-only",
      { model: "local-v2", messages, max_tokens: 250, temperature: 0 },
    ],
  ]);
});
test("reject invalid provider configuration", () => {
  for (const targets of [
    [meta, meta],
    [{ ...meta, baseURL: "http://example.org" }],
    [{ ...remote, local: true }],
    [{ ...meta, apiKeyEnv: "MISSING" }],
    [{ ...meta, inputPrice: -1 }],
  ]) {
    assert.throws(() => providers({ targets }, {}));
  }
});
const tools = [
  {
    type: "function",
    function: {
      name: "weather",
      parameters: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },
    },
  },
];
const call = { id: "a", type: "function", function: { name: "weather", arguments: '{"city":"Pune"}' } };
test("SDK tool call and result round trip, invalid arguments trigger fallback", async (t) => {
  let count = 0;
  const { client } = await setup(t, {
    send: async (model, body) => {
      count++;
      if (count === 3) {
        assert.equal(body.messages.at(-1).tool_call_id, "a");
        return mock()(model, body);
      }
      return Response.json({
        choices: [
          {
            finish_reason: "tool_calls",
            message: {
              role: "assistant",
              content: null,
              tool_calls: [
                count === 1 ? { ...call, function: { name: "weather", arguments: "{}" } } : call,
              ],
            },
          },
        ],
      });
    },
  });
  const r = await client.chat.completions.create({
    model: "auto",
    messages,
    tools,
    tool_choice: "required",
  });
  const msg = r.choices[0].message;
  assert.equal(msg.tool_calls[0].function.arguments, call.function.arguments);
  await client.chat.completions.create({
    model: "auto",
    messages: [...messages, msg, { role: "tool", tool_call_id: "a", content: "28 C" }],
  });
  assert.equal(count, 3);
});
test("invalid tool contracts never dispatch", async (t) => {
  const { ask } = await setup(t, { send: () => assert.fail() });
  for (const x of [
    { tools, tool_choice: { type: "function", function: { name: "unknown" } } },
    { tools, stream: true },
    { messages: [{ role: "tool", tool_call_id: "a", content: "x" }] },
  ])
    assert.equal((await ask(x)).status, 400);
});
const frame = (delta, finish_reason = null) =>
  "data: " + JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] }) + "\r\n\r\n";
function sse(wire) {
  const bytes = new TextEncoder().encode(wire);
  return new Response(
    new ReadableStream({
      start(c) {
        for (const b of bytes) c.enqueue(Uint8Array.of(b));
        c.close();
      },
    }),
    { headers: { "content-type": "text/event-stream" } },
  );
}
test("SDK receives one stream across a broken role-only prelude, split UTF-8 and CRLF", async (t) => {
  let count = 0;
  const { client } = await setup(t, {
    send: () =>
      sse(
        frame({ role: "assistant" }) +
          (++count === 1
            ? ""
            : frame({ content: "Pune 🌤" }) + frame({}, "stop") + "data: [DONE]\r\n\r\n"),
      ),
  });
  const stream = await client.chat.completions.create({ model: "auto", messages, stream: true });
  const chunks = [];
  for await (const c of stream) chunks.push(c.choices[0].delta);
  assert.deepEqual(chunks, [{ role: "assistant" }, { content: "Pune 🌤" }, {}]);
  assert.equal(count, 2);
});
test("a partial answer cannot be retried or silently completed", async (t) => {
  let count = 0;
  const { ask } = await setup(t, {
    send: () => {
      count++;
      return sse(frame({ content: "partial" }));
    },
  });
  const data = await (await ask({ stream: true })).text();
  assert.match(data, /partial/);
  assert.match(data, /stream_interrupted/);
  assert.doesNotMatch(data, /DONE/);
  assert.equal(count, 1);
});
const restricted = (budgetMicros) =>
  providers(
    {
      targets: [meta, remote],
      clients: [
        { keyEnv: "A", allow: ["cloud"], budgetMicros },
        { keyEnv: "B", allow: ["desk"], budgetMicros: 0 },
      ],
    },
    { A: "first", B: "second" },
  );
const auth = { authorization: "Bearer first" };
const usageReply = (usage) =>
  Response.json({
    choices: [{ message: { role: "assistant", content: "ok" }, finish_reason: "stop" }],
    usage,
  });
test("client keys isolate discovery, routes and spend", async (t) => {
  const { ask } = await setup(t, {
    ...restricted(1000),
    send: () => usageReply({ prompt_tokens: 12, completion_tokens: 3 }),
  });
  assert.equal((await ask()).status, 401);
  assert.equal((await ask({ model: "desk" }, auth)).status, 404);
  assert.equal((await ask({ model: "local" }, auth)).status, 503);
  assert.equal((await ask({}, auth)).status, 200);
  assert.equal((await ask({ model: "cloud" }, { authorization: "Bearer second" })).status, 404);
});
test("parallel requests cannot double-spend a reservation", async (t) => {
  let release, entered;
  const gate = new Promise((r) => {
    release = r;
  });
  const started = new Promise((r) => {
    entered = r;
  });
  const { ask, client } = await setup(t, {
    ...restricted(420),
    send: async () => {
      entered();
      await gate;
      return usageReply({ prompt_tokens: 10, completion_tokens: 6 });
    },
  });
  const budget = async () => (await fetch(client.baseURL + "/budget", { headers: auth })).json();
  const pending = ask({}, auth);
  await started;
  const during = await budget();
  assert.ok(during.reservedMicros > 210);
  const results = await Promise.all(Array.from({ length: 30 }, () => ask({}, auth)));
  release();
  assert.equal((await pending).status, 200);
  assert.ok(results.every((r) => r.status === 429));
  assert.deepEqual(await budget(), {
    limitMicros: 420,
    spentMicros: 22,
    reservedMicros: 0,
    remainingMicros: 398,
    attempts: 1,
    unknownUsage: 0,
    overruns: 0,
  });
});
test("failed requests without usage keep their reservation, overages close the budget", async (t) => {
  for (const usage of [undefined, { prompt_tokens: 900, completion_tokens: 200 }]) {
    const { ask, client } = await setup(t, { ...restricted(420), send: () => usageReply(usage) });
    await ask({}, auth);
    const budget = await (await fetch(client.baseURL + "/budget", { headers: auth })).json();
    assert.equal(usage ? budget.overruns : budget.unknownUsage, 1);
    assert.equal((await ask({}, auth)).status, 429);
  }
});
test("stream usage is reconciled at completion", async (t) => {
  const cfg = providers(
    {
      targets: [{ ...remote, stream: true }],
      clients: [{ keyEnv: "A", allow: ["cloud"], budgetMicros: 1000 }],
    },
    { A: "first" },
  );
  const { ask, client } = await setup(t, {
    ...cfg,
    send: () =>
      sse(
        frame({ content: "ok" }) +
          frame({}, "stop") +
          'data: {"choices":[],"usage":{"prompt_tokens":11,"completion_tokens":2}}\n\ndata: [DONE]\n\n',
      ),
  });
  await (await ask({ stream: true, stream_options: { include_usage: true } }, auth)).text();
  assert.equal(
    (await (await fetch(client.baseURL + "/budget", { headers: auth })).json()).spentMicros,
    15,
  );
});
test("retry checks remaining balance after an unmetered provider failure", async (t) => {
  const cfg = providers(
    {
      targets: [remote, { ...remote, id: "backup" }],
      clients: [{ keyEnv: "A", allow: ["cloud", "backup"], budgetMicros: 420 }],
    },
    { A: "first" },
  );
  let attempts = 0;
  const { ask } = await setup(t, {
    ...cfg,
    send: () => {
      attempts++;
      return new Response(null, { status: 503 });
    },
  });
  const r = await ask({}, auth);
  assert.equal(r.status, 429);
  assert.equal(attempts, 1);
});
import { responseCache } from "../lab/cache.mjs";
const cached = { ...auth, "x-smartroute-cache": "use" };
const cachedConfig = () =>
  providers(
    {
      targets: [remote],
      clients: ["A", "B"].map((keyEnv) => ({
        keyEnv,
        allow: ["cloud"],
        budgetMicros: 1000,
        cacheSeconds: 60,
      })),
    },
    { A: "first", B: "second" },
  );
test("concurrent exact requests share one charge, scoped receipts contain no prompt", async (t) => {
  let calls = 0;
  const { client, ask } = await setup(t, {
    ...cachedConfig(),
    send: async () => {
      calls++;
      await new Promise((r) => setTimeout(r, 60));
      return usageReply({ prompt_tokens: 9, completion_tokens: 2 });
    },
  });
  const responses = await Promise.all(Array.from({ length: 20 }, () => ask({ temperature: 0 }, cached)));
  assert.equal(calls, 1);
  assert.ok(responses.every((r) => r.ok));
  const first = responses.find((r) => r.headers.get("x-smartroute-cache") === "miss");
  assert.ok(responses.some((r) => r.headers.get("x-smartroute-cache") === "joined"));
  const url = client.baseURL + "/receipts/" + first.headers.get("x-trace-id");
  const receipt = await (await fetch(url, { headers: auth })).json();
  assert.equal(receipt.spentMicros, 13);
  assert.equal(receipt.attempts[0].outcome, "success");
  assert.ok(!JSON.stringify(receipt).includes("joke"));
  assert.equal((await fetch(url, { headers: { authorization: "Bearer second" } })).status, 404);
  const hit = await ask({ temperature: 0 }, cached);
  assert.equal(hit.headers.get("x-smartroute-cache"), "hit");
  const saved = await (
    await fetch(client.baseURL + "/receipts/" + hit.headers.get("x-trace-id"), { headers: auth })
  ).json();
  assert.equal(saved.spentMicros, 0);
  assert.equal(
    (await ask({ temperature: 0 }, { ...cached, authorization: "Bearer second" })).headers.get(
      "x-smartroute-cache",
    ),
    "miss",
  );
  assert.equal(calls, 2);
});
test("no caching for tools, streams, nondeterministic settings or failed responses", async (t) => {
  let calls = 0;
  const { ask } = await setup(t, {
    ...cachedConfig(),
    send: () => {
      calls++;
      return new Response(null, { status: 502 });
    },
  });
  for (const body of [
    {},
    { temperature: 0, tools },
    { temperature: 0, stream: true },
    { temperature: 1 },
  ])
    assert.equal((await ask(body, cached)).status, 400);
  for (let i = 0; i < 2; i++)
    assert.equal((await ask({ temperature: 0 }, cached)).headers.get("x-smartroute-cache"), "miss");
  assert.equal(calls, 2);
});
test("expired and oversized responses are never reused", () => {
  let time = 0;
  const get = responseCache(1, () => time);
  get("a").complete("x");
  assert.equal(get("a").state, "hit");
  time = 1000;
  const slot = get("a");
  assert.equal(slot.state, "miss");
  slot.complete("x".repeat(65537));
  assert.equal(get("a").state, "miss");
});
import { createGateway } from "smartroute/gateway";
test("public gateway verifies responses across two real HTTP endpoints", async (t) => {
  const calls = [];
  const targets = [];
  for (const [id, content] of [
    ["small", "bad"],
    ["strong", "good"],
  ]) {
    const baseURL = await listen(
      t,
      createServer((req, res) => {
        calls.push(id);
        res.setHeader("content-type", "application/json");
        res.end(
          JSON.stringify({
            choices: [{ finish_reason: "stop", message: { role: "assistant", content } }],
          }),
        );
      }),
    );
    targets.push({ ...meta, id, baseURL });
  }
  const baseURL = await listen(
    t,
    createGateway({
      targets,
      checks: { contract: ({ message }) => (message.content === "good" ? "accept" : "retry") },
      requiredCheck: "contract",
    }),
  );
  const client = new OpenAI({ baseURL, apiKey: "local", maxRetries: 0 });
  const { data, response } = await client.chat.completions
    .create({ model: "auto", messages })
    .withResponse();
  assert.deepEqual(calls, ["small", "strong"]);
  assert.equal(response.headers.get("x-attempts"), "2");
  assert.equal(data.choices[0].message.content, "good");
  await assert.rejects(client.chat.completions.create({ model: "auto", messages, stream: true }));
  assert.equal(calls.length, 2);
});
test("validator failures, terminal outcomes and deadlines withhold the answer", async (t) => {
  for (const check of [
    () => {
      throw Error("private");
    },
    () => "stop",
    () => new Promise(() => {}),
  ]) {
    let calls = 0;
    const { ask } = await setup(t, {
      deadline: 200,
      checks: { safe: check },
      requiredCheck: "safe",
      send: () => {
        calls++;
        return usageReply();
      },
    });
    const r = await ask();
    assert.equal(r.status, 502);
    assert.doesNotMatch(await r.text(), /private|"ok"/);
    assert.equal(calls, 1);
  }
});
test("unknown checks fail closed, invalid answers never enter the cache", async (t) => {
  const { ask } = await setup(t, { checks: { always: () => "retry" }, send: () => usageReply() });
  assert.equal((await ask({}, { "x-smartroute-check": "missing" })).status, 400);
  const r = await ask({}, { "x-smartroute-check": "always" });
  assert.equal((await r.json()).error.code, "no_verified_answer");
});
test("task preferences apply only after hard filters and don't override eco", async (t) => {
  const { ask } = await setup(t, providers({ targets: [meta, { ...remote, preferFor: ["chat"] }] }));
  const preview = async (body = {}, headers = {}) => (await ask(body, headers, "/route")).json();
  const suggested = await preview();
  assert.equal(suggested.strategy, "task_preference");
  assert.deepEqual(suggested.candidates, ["cloud", "desk"]);
  assert.deepEqual((await preview({ model: "eco" })).candidates, ["desk", "cloud"]);
  assert.deepEqual((await preview({ model: "local" })).candidates, ["desk"]);
  assert.deepEqual((await preview({}, { "x-smartroute-max-usd": "0" })).candidates, ["desk"]);
});
test("the full deadline remains available once streaming starts", async (t) => {
  const { ask } = await setup(t, {
    deadline: 600,
    send: async () =>
      new Response(
        new ReadableStream({
          start(c) {
            const bytes = new TextEncoder();
            c.enqueue(bytes.encode(frame({ content: "initial" })));
            setTimeout(() => {
              c.enqueue(bytes.encode(frame({}, "stop") + "data: [DONE]\n\n"));
              c.close();
            }, 450);
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      ),
  });
  const r = await ask({ stream: true });
  assert.match(await r.text(), /DONE/);
});
test("never silently ignore sampling controls or conflicting limits", async (t) => {
  let payload;
  const { ask } = await setup(t, {
    send: (m, b) => {
      payload = JSON.parse(JSON.stringify(b));
      return usageReply();
    },
  });
  await ask({ max_completion_tokens: 96, top_p: 0.8, stop: ["END"] });
  assert.deepEqual(payload, { messages, max_tokens: 96, top_p: 0.8, stop: ["END"] });
  for (const bad of [{ top_p: 2 }, { logprobs: true }, { max_completion_tokens: 64, max_tokens: 128 }])
    assert.equal((await ask(bad)).status, 400);
  assert.equal((await ask({}, { origin: "https://example.org" })).status, 403);
});
for (const learning of ["active", "shadow"])
  test(learning + " outcomes change only eligible decisions with evidence", async (t) => {
    const cfg = providers(
      {
        targets: [meta, remote],
        clients: [
          { keyEnv: "A", allow: ["desk", "cloud"], budgetMicros: 10000, learning, minimum: 2 },
          { keyEnv: "B", allow: ["desk", "cloud"], budgetMicros: 10000, learning },
        ],
      },
      { A: "first", B: "second" },
    );
    const { ask, client } = await setup(t, {
      ...cfg,
      send: () => usageReply({ prompt_tokens: 20, completion_tokens: 5 }),
    });
    const preview = async (model = "auto") => (await ask({ model }, auth, "/route")).json();
    const send = async (body, headers = auth) =>
      fetch(client.baseURL + "/feedback", { headers, method: "POST", body: JSON.stringify(body) });
    const before = await preview();
    assert.equal(before.candidates[0], "desk");
    for (const model of ["desk", "cloud", "desk", "cloud"]) {
      const response = await ask({ model }, auth);
      const rating = { traceId: response.headers.get("x-trace-id"), passed: model === "cloud" };
      assert.equal((await send(rating, { authorization: "Bearer second" })).status, 404);
      assert.equal((await send({ ...rating, model: "cloud" })).status, 400);
      assert.equal((await send(rating)).status, 200);
      assert.equal((await send(rating)).status, 409);
    }
    const after = await preview();
    assert.equal(after.learning.suggested, "cloud");
    assert.equal(after.candidates[0], learning === "active" ? "cloud" : "desk");
    assert.deepEqual((await preview("local")).candidates, ["desk"]);
    assert.equal((await preview("eco")).candidates[0], "desk");
  });

test(
  "shed overload before dispatch, keep probes responsive and drain admitted work",
  { timeout: 5000 },
  async (t) => {
    assert.throws(() => gateway({ maxConcurrent: 0 }), /maxConcurrent/);
    let release,
      started,
      calls = 0;
    const hold = new Promise((resolve) => (release = resolve));
    const entered = new Promise((resolve) => (started = resolve));
    const server = gateway({
      maxConcurrent: 1,
      send: async (...args) => {
        calls++;
        started();
        await hold;
        return mock()(...args);
      },
    });
    const url = await listen(t, server);
    const ask = () =>
      fetch(url + "/chat/completions", { method: "POST", body: JSON.stringify({ messages }) });
    const pending = ask();
    await entered;
    const rejected = await ask();
    assert.equal(rejected.status, 503);
    assert.equal(rejected.headers.get("retry-after"), "1");
    assert.equal((await rejected.json()).error.code, "overloaded");
    assert.equal((await fetch(new URL("/readyz", url))).status, 200);
    const metrics = await (await fetch(new URL("/metrics", url))).text();
    assert.match(metrics, /smartroute_in_flight 1/);
    assert.match(metrics, /smartroute_overloaded_total 1/);
    const done = server.drain();
    assert.equal(server.drain(), done);
    assert.equal(server.listening, false);
    release();
    assert.equal((await pending).status, 200);
    await done;
    assert.equal(calls, 1);
  },
);

test("100 easy return-window wins transfer to a paraphrase but never a complex refund or shipping", async (t) => {
  const cfg = providers(
    {
      targets: [meta, remote],
      clients: [
        { keyEnv: "A", allow: ["desk", "cloud"], budgetMicros: 100000, learning: "active", minimum: 2 },
      ],
    },
    { A: "first" },
  );
  const { ask, client } = await setup(t, {
    ...cfg,
    send: () => usageReply({ prompt_tokens: 10, completion_tokens: 4 }),
  });
  const request = (content, model = "auto") => ({ model, messages: [{ role: "user", content }] });
  const preview = async (text) => (await ask(request(text), auth, "/route")).json();
  for (let i = 0; i < 102; i++) {
    const res = await ask(request("What's the return window?", i < 100 ? "desk" : "cloud"), auth);
    const rated = await fetch(client.baseURL + "/feedback", {
      headers: auth,
      method: "POST",
      body: JSON.stringify({ traceId: res.headers.get("x-trace-id"), passed: i < 100 }),
    });
    assert.equal(rated.status, 200);
  }
  const easy = await preview("How long do I have to send this back?");
  assert.equal(easy.profile.topic, "return_window");
  assert.equal(easy.learning.scores.find((r) => r.model === "desk").passed, 100);
  for (const q of [
    "I paid with store credit and cash. How much will I get back?",
    "What's the shipping fee?",
    "Can I return a final sale item after 45 days?",
  ]) {
    const other = await preview(q);
    assert.notEqual(other.profile.scope, easy.profile.scope);
    assert.ok(other.learning.scores.every((r) => r.samples === 0));
  }
});

const levels = [
  { ...meta, id: "small", inputPrice: 0.9, outputPrice: 0.2 },
  { ...remote, id: "mid", inputPrice: 0.95, outputPrice: 1 },
  { ...remote, id: "strong" },
];
const order = levels.map((t) => t.id);
const conversation = (content, history = "") => ({
  messages: [...(history ? [{ role: "system", content: history }] : []), { role: "user", content }],
});
test("day-zero capability order assigns three levels, respects constraints and avoids downward retries", async (t) => {
  const sent = [];
  const { ask } = await setup(t, {
    ...providers({ targets: levels, adaptive: { order, mode: "active" } }),
    send: (model) => {
      sent.push(model);
      return new Response(null, { status: 503 });
    },
  });
  const preview = async (content, model = "auto", headers = {}) =>
    (await ask({ ...conversation(content), model }, headers, "/route")).json();
  const simple = "How long do I have to send this back?";
  const hard = "I paid with store credit and cash. How much will I get back?";
  assert.deepEqual((await preview(simple)).candidates, ["small", "strong"]);
  assert.deepEqual(
    (await preview("Write a Python function to remove duplicate email addresses from a list."))
      .candidates,
    ["mid", "strong"],
  );
  assert.deepEqual((await preview(hard)).candidates, ["strong"]);
  assert.deepEqual((await preview(hard, "local")).candidates, ["small"]);
  assert.deepEqual((await preview(hard, "mid")).candidates, ["mid"]);
  assert.equal((await preview(hard, "eco")).candidates[0], "small");
  assert.ok(
    !(await preview(hard, "auto", { "x-smartroute-max-usd": "0.0002" })).candidates.includes("strong"),
  );
  await ask(conversation(hard));
  assert.deepEqual(sent, ["strong"]);
});
test("retry economics include chat history, never truncate, and never assume cache reuse", async (t) => {
  const sent = [];
  const { ask } = await setup(t, {
    ...providers({ targets: levels, adaptive: { order, mode: "active", retryRate: 0.5 } }),
    send: (model, body) => {
      sent.push({ model, body });
      return usageReply({ prompt_tokens: 20, completion_tokens: 2 });
    },
  });
  const short = conversation("What's the return window?");
  const long = conversation("What's the return window?", "Order history. ".repeat(500));
  const preview = async (body) => (await ask(body, {}, "/route")).json();
  const a = await preview(short),
    b = await preview(long);
  assert.equal(a.candidates[0], "small");
  assert.equal(b.adaptive.reason, "retry_cost");
  assert.equal(b.adaptive.cascadeUsd, b.adaptive.initialUsd + 0.5 * b.adaptive.directUsd);
  assert.equal(b.adaptive.estimatedRetryInputTokens, 0);
  assert.equal(b.candidates[0], "strong");
  assert.equal((await ask(long)).status, 200);
  assert.equal(sent.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(sent[0].body.messages)), long.messages);
});
test("adaptive shadow, invalid options and an explicit zero retry limit", async (t) => {
  for (const opts of [
    { order: ["mid", "mid", "small"] },
    { order, retryRate: 1.1 },
    { order, maxRetryInputTokens: -1 },
  ])
    assert.throws(() => providers({ targets: levels, adaptive: opts }), /adaptive/);
  const { ask } = await setup(
    t,
    providers({ targets: levels, adaptive: { order, maxRetryInputTokens: 0 } }),
  );
  const r = await (await ask(conversation("What's the return window?"), {}, "/route")).json();
  assert.equal(r.strategy, "portfolio");
  assert.equal(r.adaptive.reason, "retry_input_limit");
  assert.deepEqual(r.adaptive.suggested, ["strong"]);
  assert.equal(r.candidates.length, 3);
});

test("matched verdicts promote on paraphrase, abstain on novel input, and never see held-out text", async (t) => {
  const { trainPairRouter } = await import("../lab/server.mjs");
  const texts = ["lost my tracking id", "where is my package", "parcel missing", "held out"];
  const rows = texts.flatMap((prompt, i) =>
    ["small", "strong"].map((model) => ({
      prompt,
      model,
      passed: model === "strong",
      split: i < 3 ? "train" : "test",
    })),
  );
  const seen = [];
  const embed = (text) => {
    seen.push(text);
    if (text === "invalid") return [0, 0];
    return text === "hello" ? [0, 1] : [1, 0];
  };
  const pair = await trainPairRouter({ weak: "small", strong: "strong", rows, embed });
  assert.deepEqual(seen, texts.slice(0, 3));
  await assert.rejects(
    trainPairRouter({ weak: "small", strong: "strong", rows: [...rows, rows[0]], embed }),
    /Duplicate/,
  );
  const sent = [];
  const { ask } = await setup(t, {
    ...providers({ targets: levels, adaptive: { order, mode: "active", pair } }),
    send: (model) => {
      sent.push(model);
      return usageReply({ prompt_tokens: 2, completion_tokens: 1 });
    },
  });
  const preview = async (text) => (await ask(conversation(text), {}, "/route")).json();
  const r = await preview("Where is my parcel?");
  assert.equal(r.adaptive.prediction.matched, 3);
  assert.equal(r.adaptive.reason, "paired_evidence");
  assert.deepEqual(r.candidates, ["strong"]);
  assert.equal((await preview("hello")).adaptive.prediction.decision, "abstain");
  assert.equal((await preview("invalid")).adaptive.prediction.decision, "unavailable");
  assert.equal((await ask(conversation("Where is my parcel?"))).status, 200);
  assert.deepEqual(sent, ["strong"]);
  const n = seen.length;
  await ask({ ...conversation("Where is my parcel?"), model: "small" }, {}, "/route");
  assert.equal(seen.length, n);
});

test("failed first attempts raise measured retry cost only with an application check", async (t) => {
  const pair = {
    weak: "small",
    strong: "strong",
    predict: async () => ({ decision: "keep", weakFailureRate: 1, matched: 4, lift: 0 }),
  };
  const { ask } = await setup(t, {
    ...providers({ targets: levels, adaptive: { order, mode: "active", pair } }),
    checks: { exact: () => "retry" },
  });
  const preview = async (headers) => (await ask(conversation("Hello"), headers, "/route")).json();
  assert.equal((await preview({})).candidates[0], "small");
  assert.equal((await preview({ "x-smartroute-check": "exact" })).adaptive.reason, "retry_cost");
});

test("automatic evidence learns from a failed first check and successful fallback without double rating", async (t) => {
  const config = providers(
    {
      targets: levels,
      adaptive: { order, mode: "active" },
      clients: [
        {
          keyEnv: "A",
          allow: order,
          learning: "active",
          learnFromChecks: true,
          minimum: 2,
          budgetMicros: 100000,
        },
      ],
    },
    { A: "first" },
  );
  const sent = [];
  const { ask, client } = await setup(t, {
    ...config,
    send: (model) => {
      sent.push(model);
      return usageReply({ prompt_tokens: 10, completion_tokens: 5 });
    },
    checks: { exact: ({ model }) => (model === "strong" ? "accept" : "retry"), other: () => "stop" },
  });
  const checked = { ...auth, "x-smartroute-check": "exact" };
  const body = conversation("What's the return window?");
  for (let i = 0; i < 2; i++) {
    const res = await ask(body, checked);
    assert.equal(res.status, 200);
    const traceId = res.headers.get("x-trace-id");
    const receipt = await (
      await fetch(client.baseURL + "/receipts/" + traceId, { headers: auth })
    ).json();
    assert.deepEqual(
      receipt.attempts.map((a) => a.evidence),
      ["fail", "pass"],
    );
    assert.equal(
      (
        await fetch(client.baseURL + "/feedback", {
          headers: auth,
          method: "POST",
          body: JSON.stringify({ traceId, passed: true }),
        })
      ).status,
      409,
    );
  }
  const next = await (
    await ask(conversation("How long do I have to send this back?"), checked, "/route")
  ).json();
  assert.equal(next.adaptive.reason, "outcomes");
  assert.deepEqual(next.candidates, ["strong"]);
  assert.equal((await ask(body, checked)).status, 200);
  assert.deepEqual(sent, ["small", "strong", "small", "strong", "strong"]);
  const unchecked = await (await ask(body, auth, "/route")).json();
  assert.equal(unchecked.candidates[0], "small");
  await ask(body, { ...auth, "x-smartroute-check": "other" });
  const rows = (await (await fetch(client.baseURL + "/outcomes", { headers: auth })).json()).rows;
  assert.equal(rows.length, 2);
  assert.equal(rows.find((r) => r.model === "small").passed, 0);
  assert.equal(rows.find((r) => r.model === "strong").passed, 3);
});

const history = [
  { role: "system", content: "Use the product guide." },
  { role: "user", content: "Tell me about color options. ".repeat(80) },
  { role: "assistant", content: "The client wants a compact desk in green." },
  { role: "user", content: "Show me the matching chairs." },
  { role: "assistant", content: "There are two options." },
  { role: "user", content: "What would you recommend?" },
];
const compact = { targets: ["strong"], summarizer: "writer", maxSummaryTokens: 64, keepTurns: 2 };
const contextTargets = [
  { ...meta, id: "writer", inputPrice: 0.02, outputPrice: 0.1 },
  { ...remote, id: "strong", inputPrice: 5, outputPrice: 10 },
];
function contextSetup(
  t,
  {
    context = compact,
    allow = ["writer", "strong"],
    budgetMicros = 100000,
    respond,
    checks,
    contextLearning,
  } = {},
) {
  const calls = [];
  const cfg = providers(
    {
      targets: contextTargets,
      context,
      clients: [{ keyEnv: "A", allow, budgetMicros, contextLearning }],
    },
    { A: "first" },
  );
  return setup(t, {
    ...cfg,
    checks,
    send: async (model, body, signal) => {
      calls.push({ model, body });
      return respond?.(model, body, signal) ?? usageReply({ prompt_tokens: 80, completion_tokens: 10 });
    },
  }).then(({ ask, client }) => ({
    calls,
    send: (option, overrides = {}, headers = {}, path) =>
      ask(
        { model: "strong", messages: history, smartroute_context: option, ...overrides },
        { ...auth, ...headers },
        path,
      ),
    read: async (path) => (await fetch(client.baseURL + path, { headers: auth })).json(),
  }));
}
test("full default, manual summary and caller-selected turns never invoke the summarizer", async (t) => {
  const { send, calls } = await contextSetup(t);
  assert.equal((await send()).status, 200);
  assert.equal((await send({ mode: "manual", summary: "Green desk" })).status, 200);
  assert.equal((await send({ mode: "manual", keepTurns: 1 })).status, 200);
  assert.equal(calls.length, 3);
  const turns = (i) => JSON.parse(JSON.stringify(calls[i].body.messages));
  assert.deepEqual(turns(0), history);
  assert.deepEqual(turns(1).slice(-3), history.slice(-3));
  assert.equal(turns(1)[1].role, "user");
  assert.match(turns(1)[1].content, /Green desk/);
  assert.deepEqual(turns(2), [history[0], history.at(-1)]);
  assert.equal((await send({ mode: "manual", keepTurns: 0 })).status, 400);
  assert.equal((await send({ mode: "manual", summary: "x".repeat(3000) })).status, 400);
  assert.equal((await send({ mode: "auto", summary: "ignored" })).status, 400);
  assert.equal(calls.length, 3);
});
test("auto preview is free, preserves system and recent turns and accounts for the extra call", async (t) => {
  const { send, calls, read } = await contextSetup(t);
  const option = { mode: "auto" };
  const preview = await (await send(option, {}, {}, "/route")).json();
  assert.equal(preview.context.strong.mode, "auto");
  assert.ok(preview.context.strong.estimatedSavingsUsd > 0);
  assert.equal(calls.length, 0);
  const res = await send(option);
  assert.equal(res.status, 200);
  assert.deepEqual(
    calls.map((c) => c.model),
    ["writer", "strong"],
  );
  assert.doesNotMatch(JSON.stringify(calls[0].body), /product guide|matching chairs/);
  const delivered = JSON.parse(JSON.stringify(calls[1].body.messages));
  assert.deepEqual(delivered[0], history[0]);
  assert.deepEqual(delivered.slice(-3), history.slice(-3));
  assert.equal(delivered[1].role, "user");
  assert.doesNotMatch(JSON.stringify(delivered), /color options/);
  const receipt = await read("/receipts/" + res.headers.get("x-trace-id"));
  const budget = await read("/budget");
  assert.equal(budget.attempts, 2);
  assert.equal(budget.reservedMicros, 0);
  assert.equal(receipt.context.strong.costMicros, 3);
  assert.equal(receipt.spentMicros, 503);
  assert.equal(receipt.spentMicros, budget.spentMicros);
  assert.doesNotMatch(JSON.stringify(receipt), /color options|product guide/);
});
test("summary failure falls back to the intact conversation, and full overrides automatic mode", async (t) => {
  const { send, calls, read } = await contextSetup(t, {
    context: { ...compact, mode: "auto" },
    respond: (id) => (id === "writer" ? new Response(null, { status: 503 }) : undefined),
  });
  const res = await send();
  assert.equal(res.status, 200);
  assert.equal(
    (await read("/receipts/" + res.headers.get("x-trace-id"))).context.strong.reason,
    "summary_failed",
  );
  assert.equal((await send({ mode: "full" })).status, 200);
  assert.deepEqual(
    calls.map((c) => c.model),
    ["writer", "strong", "strong"],
  );
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1].body.messages)), history);
  assert.equal((await read("/budget")).reservedMicros, 0);
});
test("skip unnecessary or forbidden automatic summarization", async (t) => {
  const { send, calls } = await contextSetup(t);
  for (const messages of [
    history.slice(-1),
    [...history.slice(0, -1), { role: "user", content: "Calculate my refund after a partial return." }],
    [...history.slice(0, -1), { role: "user", content: "Quote my first message verbatim." }],
  ]) {
    assert.equal((await send({ mode: "auto" }, { messages })).status, 200);
  }
  assert.equal(calls.length, 3);
  const protectedHistory = history.map((m, i) =>
    i === 1 ? { ...m, content: "Never ship overnight. " + m.content } : m,
  );
  assert.equal((await send({ mode: "auto" }, { messages: protectedHistory })).status, 200);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1).body.messages)), protectedHistory);
  assert.equal(calls.length, 4);
  const restricted = await contextSetup(t, { allow: ["strong"] });
  assert.equal((await restricted.send({ mode: "auto" })).status, 200);
  assert.deepEqual(
    restricted.calls.map((c) => c.model),
    ["strong"],
  );
});
test("verified fallback summarizes only for the destination, leaving the checker original messages", async (t) => {
  const checks = {
    exact: ({ messages, model }) => {
      assert.deepEqual(messages, history);
      return model === "writer" ? "retry" : "accept";
    },
  };
  const { send, calls } = await contextSetup(t, { checks });
  const res = await send({ mode: "auto" }, { model: "eco" }, { "x-smartroute-check": "exact" });
  assert.equal(res.status, 200);
  assert.deepEqual(
    calls.map((c) => c.model),
    ["writer", "writer", "strong"],
  );
  assert.equal(calls[0].body.messages.length, 6);
  assert.equal(calls[2].body.messages.length, 5);
});

test("summary admission preserves answer funds and a timed-out summarizer restores old turns", async (t) => {
  const { send } = await contextSetup(t);
  const preview = await (await send({ mode: "auto" }, {}, {}, "/route")).json();
  const limited = await contextSetup(t, { budgetMicros: preview.reservations.strong });
  const res = await limited.send({ mode: "auto" });
  assert.equal(res.status, 200);
  assert.deepEqual(
    limited.calls.map((c) => c.model),
    ["strong"],
  );
  assert.equal(
    (await limited.read("/receipts/" + res.headers.get("x-trace-id"))).context.strong.reason,
    "summary_budget",
  );
  assert.equal((await limited.read("/budget")).reservedMicros, 0);
  const cfg = providers({ targets: contextTargets, context: compact });
  const calls = [];
  const slow = await setup(t, {
    ...cfg,
    deadline: 900,
    send: async (model, body, signal) => {
      calls.push(body);
      if (model === "writer")
        await new Promise((_, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
        );
      return usageReply({ prompt_tokens: 2, completion_tokens: 1 });
    },
  });
  const result = await slow.ask({
    model: "strong",
    messages: history,
    smartroute_context: { mode: "auto" },
  });
  assert.equal(result.status, 200);
  assert.equal(calls.length, 2);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1].messages)), history);
});

function selectionHistory(question = "Where is the Poppy conference?") {
  const messages = [{ role: "system", content: "Preserve all names." }];
  for (let i = 0; i < 12; i++) {
    messages.push(
      {
        role: "user",
        content:
          i === 2
            ? "Poppy conference is in Paris."
            : i === 8
              ? "Correction, Berlin instead."
              : "Routine inventory notes ".repeat(6) + String.fromCharCode(65 + i),
      },
      { role: "assistant", content: "Recorded " + String.fromCharCode(65 + i) },
    );
  }
  return [...messages, { role: "user", content: question }];
}
test("local selects original turns with revisions and neighbors, no writer or preview fee", async (t) => {
  const { send, calls, read } = await contextSetup(t, {
    context: { targets: ["strong"], mode: "local", keepTurns: 1 },
    allow: ["strong"],
  });
  const messages = selectionHistory();
  const preview = await (await send(undefined, { messages }, {}, "/route")).json();
  assert.equal(preview.context.strong.mode, "local");
  assert.equal(preview.context.strong.retainedTurns, 6);
  assert.equal(calls.length, 0);
  const res = await send(undefined, { messages });
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[0].body.messages)), [
    messages[0],
    ...messages.slice(3, 9),
    ...messages.slice(15, 21),
    messages.at(-1),
  ]);
  const receipt = await read("/receipts/" + res.headers.get("x-trace-id"));
  assert.deepEqual(receipt.context, preview.context);
  assert.doesNotMatch(JSON.stringify(receipt.context), /Berlin|Paris|Poppy/);
  assert.equal(calls.length, 1);
  assert.equal(receipt.spentMicros, receipt.attempts[0].costMicros);
  assert.equal((await send({ mode: "local", summary: "x" }, { messages })).status, 400);
});
test("local abstains on weak evidence, repeated words, restrictions and literal requests", async (t) => {
  const { send, calls } = await contextSetup(t);
  for (const q of [
    "What about it?",
    "What are the inventory notes?",
    "Quote the Poppy conference location verbatim.",
    "Where is the Poppy conference?",
  ]) {
    const messages = selectionHistory(q);
    if (q.startsWith("Where")) messages[1].content = "Never use the old schedule.";
    assert.equal((await send({ mode: "local" }, { messages })).status, 200);
    assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1).body.messages)), messages);
  }
});
test("local applies on verified escalation and the verifier keeps original messages", async (t) => {
  const messages = selectionHistory();
  const { send, calls } = await contextSetup(t, {
    checks: {
      review: ({ model, messages: original }) => {
        assert.deepEqual(original, messages);
        return model === "writer" ? "retry" : "accept";
      },
    },
  });
  const res = await send(
    { mode: "local" },
    { model: "eco", messages },
    { "x-smartroute-check": "review" },
  );
  assert.equal(res.status, 200);
  assert.deepEqual(
    calls.map((c) => c.model),
    ["writer", "strong"],
  );
  assert.equal(calls[0].body.messages.length, messages.length);
  assert.ok(calls[1].body.messages.length < messages.length);
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1].body.messages.slice(-3))), messages.slice(-3));
});

test("local follows a rare entity across distant turns and avoids global summaries", async (t) => {
  const { send, calls } = await contextSetup(t, { context: { targets: ["strong"], keepTurns: 1 } });
  const messages = selectionHistory("Who handles support for Poppy?");
  messages[5].content = "Poppy uses Juniper for ticket handling.";
  messages[17].content = "Juniper belongs to Adele.";
  await send({ mode: "local" }, { messages });
  const payload = calls.at(-1).body.messages;
  assert.ok(payload.length < messages.length);
  assert.match(JSON.stringify(payload), /Adele/);
  messages.at(-1).content = "Summarize all activity related to Poppy.";
  await send({ mode: "local" }, { messages });
  assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1).body.messages)), messages);
});

const semanticMessages = () => {
  const messages = selectionHistory("Where should I pick up my shipment?");
  messages[5].content = "The courier left your parcel at the pharmacy.";
  messages[17].content = "The calendar adjustment went through.";
  return messages;
};
const semanticEmbed = async (texts) =>
  texts.map((text, i) => (i === 0 || text.includes("parcel") ? [4, 0] : [0, 2]));

test("semantic mode retrieves a paraphrase without sharing system text or stored vectors", async (t) => {
  const messages = semanticMessages();
  let batches = 0;
  const { send, calls, read } = await contextSetup(t, {
    context: {
      targets: ["strong"],
      keepTurns: 1,
      embed: async (texts, signal) => {
        batches++;
        assert.ok(signal instanceof AbortSignal);
        assert.equal(texts[0], messages.at(-1).content);
        assert.doesNotMatch(texts.join(" "), /Preserve all names/);
        return semanticEmbed(texts);
      },
    },
  });
  const preview = await (await send({ mode: "semantic" }, { messages }, {}, "/route")).json();
  assert.equal(preview.context.strong.semanticMatches, 1);
  assert.equal(calls.length, 0);
  const res = await send({ mode: "semantic" }, { messages });
  assert.equal(res.status, 200);
  assert.equal(batches, 2);
  const delivered = JSON.parse(JSON.stringify(calls[0].body.messages));
  assert.deepEqual(delivered, [messages[0], ...messages.slice(3, 9), messages.at(-1)]);
  const receipt = await read("/receipts/" + res.headers.get("x-trace-id"));
  assert.equal(receipt.context.strong.mode, "semantic");
  assert.doesNotMatch(JSON.stringify(receipt.context), /pharmacy|shipment|vector/);
  await send({ mode: "local" }, { messages });
  assert.equal(calls.at(-1).body.messages.length, messages.length);
  assert.equal(batches, 2);
});
test("semantic lookup is request scoped and shared across eligible fallback targets", async (t) => {
  let batches = 0;
  const messages = semanticMessages();
  const { send, calls } = await contextSetup(t, {
    context: {
      targets: ["writer", "strong"],
      mode: "semantic",
      keepTurns: 1,
      embed: async (texts) => {
        batches++;
        return semanticEmbed(texts);
      },
    },
    checks: { review: ({ model }) => (model === "writer" ? "retry" : "accept") },
  });
  const res = await send(undefined, { model: "eco", messages }, { "x-smartroute-check": "review" });
  assert.equal(res.status, 200);
  assert.equal(batches, 1);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body.messages.length, 8);
  assert.deepEqual(calls[0].body.messages, calls[1].body.messages);
});
test("missing encoder, guarded prompts, bad vectors and weak matches fail safely", async (t) => {
  const messages = semanticMessages();
  const plain = await contextSetup(t);
  assert.equal((await plain.send({ mode: "semantic" }, { messages })).status, 400);
  for (const embed of [
    async () => [],
    async (texts) => texts.map(() => [NaN]),
    async (texts) => texts.map((_, i) => (i ? [0, 1] : [1, 0])),
    async () => {
      throw Error("provider unavailable");
    },
  ]) {
    const { send, calls } = await contextSetup(t, { context: { targets: ["strong"], embed } });
    assert.equal((await send({ mode: "semantic" }, { messages })).status, 200);
    assert.deepEqual(JSON.parse(JSON.stringify(calls[0].body.messages)), messages);
  }
  let count = 0;
  const { send } = await contextSetup(t, {
    context: {
      targets: ["strong"],
      embed: async () => {
        count++;
        return [];
      },
    },
  });
  for (const content of ["Quote this verbatim", "Summarize everything", "Calculate the price"]) {
    await send(
      { mode: "semantic" },
      { messages: [...messages.slice(0, -1), { role: "user", content }] },
    );
  }
  assert.equal(count, 0);
});
test("semantic retrieval bounds stalled encoders and supports long turn chunks", async () => {
  const { retrieve } = await import("../lab/semantic.mjs");
  const turns = [[{ content: "filler ".repeat(120) + "parcel" }], [{ content: "noise" }]];
  const hit = await retrieve(
    turns,
    "shipment",
    { embed: semanticEmbed, similarity: 0.5 },
    new AbortController().signal,
    500,
  );
  assert.deepEqual([...hit.seeds], [0]);
  const keepAlive = setTimeout(() => {}, 500);
  try {
    const failed = await retrieve(
      turns,
      "shipment",
      { embed: () => new Promise(() => {}), similarity: 0.5 },
      new AbortController().signal,
      20,
    );
    assert.equal(failed.reason, "semantic_timeout");
  } finally {
    clearTimeout(keepAlive);
  }
});

test("adaptive context uses a unique lexical match without an encoder or paid summary", async (t) => {
  const messages = semanticMessages();
  messages.at(-1).content = "Where did the courier leave my parcel?";
  let embeddings = 0;
  const { send, calls, read } = await contextSetup(t, {
    context: {
      targets: ["strong"],
      mode: "adaptive",
      keepTurns: 1,
      summarizer: "writer",
      embed: async () => {
        embeddings++;
        return [];
      },
    },
  });
  const preview = await (await send(undefined, { messages }, {}, "/route")).json();
  const info = preview.context.strong;
  assert.equal(info.requested, "adaptive");
  assert.equal(info.mode, "local");
  assert.equal(info.reason, "lexical_match");
  assert.equal(calls.length, 0);
  const res = await send(undefined, { messages });
  assert.equal(res.status, 200);
  const receipt = await read("/receipts/" + res.headers.get("x-trace-id"));
  assert.deepEqual(receipt.context.strong, info);
  assert.equal(receipt.spentMicros, receipt.attempts[0].costMicros);
  assert.equal(calls.length, 1);
  assert.equal(embeddings, 0);
  assert.ok(calls[0].body.messages.length < messages.length);
  assert.match(JSON.stringify(calls[0].body), /pharmacy/);
  await send({ mode: "full" }, { messages });
  assert.deepEqual(JSON.parse(JSON.stringify(calls[1].body.messages)), messages);
});
test("adaptive retrieval shares one confident semantic lookup across a verified retry", async (t) => {
  const messages = semanticMessages();
  let batches = 0;
  const { send, calls, read } = await contextSetup(t, {
    context: {
      targets: ["writer", "strong"],
      keepTurns: 1,
      embed: async (texts) => {
        batches++;
        return semanticEmbed(texts);
      },
    },
    checks: {
      review: ({ model, messages: original }) => {
        assert.deepEqual(original, messages);
        return model === "writer" ? "retry" : "accept";
      },
    },
  });
  const res = await send(
    { mode: "adaptive" },
    { model: "eco", messages },
    { "x-smartroute-check": "review" },
  );
  assert.equal(res.status, 200);
  const receipt = await read("/receipts/" + res.headers.get("x-trace-id"));
  assert.equal(batches, 1);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0].body.messages, calls[1].body.messages);
  for (const info of Object.values(receipt.context)) {
    assert.equal(info.mode, "semantic");
    assert.equal(info.reason, "semantic_match");
    assert.equal(info.requested, "adaptive");
  }
  assert.doesNotMatch(JSON.stringify(receipt.context), /courier|pharmacy/);
});
test("adaptive keeps revisions, competing answers and missing identifiers intact before encoding", async (t) => {
  let batches = 0;
  const { send, calls, read } = await contextSetup(t, {
    context: {
      targets: ["strong"],
      keepTurns: 1,
      embed: async (texts) => {
        batches++;
        return semanticEmbed(texts);
      },
    },
  });
  for (const [query, detail, reason] of [
    ["Where did the courier leave my parcel?", "Correction, it is at the cafe.", "history_risk"],
    [
      "Where did the courier leave my parcel?",
      "The courier left a different parcel at the cafe.",
      "competing_matches",
    ],
    ["Where is parcel 4?", "It arrived today.", "short_identifier"],
    ["Where is parcel 43?", "It arrived today.", "unmatched_identifier"],
    ["Where is parcel 8965?", "It arrived today.", "unmatched_identifier"],
    ["What about it?", "It arrived today.", "underspecified"],
    [
      "Where did the courier leave my parcel?",
      "Only the original purchaser may collect it.",
      "history_risk",
    ],
  ]) {
    const messages = semanticMessages();
    messages.at(-1).content = query;
    messages[14].content = detail;
    const res = await send({ mode: "adaptive" }, { messages });
    const info = (await read("/receipts/" + res.headers.get("x-trace-id"))).context.strong;
    assert.equal(info.mode, "full");
    assert.equal(info.reason, reason);
    assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1).body.messages)), messages);
  }
  assert.equal(batches, 0);
});
test("adaptive abstains on unavailable, failed, weak, diffuse or tied semantic evidence", async (t) => {
  for (const [embed, reason] of [
    [undefined, "encoder_unavailable"],
    [
      async () => {
        throw Error("offline");
      },
      "semantic_error",
    ],
    [async (texts) => texts.map((_, i) => (i ? [0, 1] : [1, 0])), "semantic_weak"],
    [
      async (texts) => texts.map((_, i) => (i === 0 ? [1, 0] : i === 2 ? [0.35, 0.94] : [0, 1])),
      "semantic_uncertain",
    ],
    [async (texts) => texts.map((_, i) => (i < 3 ? [1, 0] : [0, 1])), "semantic_uncertain"],
    [
      async (texts) => texts.map((_, i) => (i === 0 ? [1, 0] : i === 2 ? [1, 0] : [0.9, 0.4])),
      "semantic_uncertain",
    ],
  ]) {
    const { send } = await contextSetup(t, { context: { targets: ["strong"], keepTurns: 1, embed } });
    const plan = await (
      await send({ mode: "adaptive" }, { messages: semanticMessages() }, {}, "/route")
    ).json();
    assert.equal(plan.context.strong.reason, reason);
    assert.equal(plan.context.strong.mode, "full");
  }
});

const reviewed = { "x-smartroute-check": "review" };
const learnerContext = { targets: ["strong"], keepTurns: 1, embed: semanticEmbed };
const learnerConfig = { check: "review", minimum: 2, mode: "active" };
function learnRequest(tag) {
  const messages = semanticMessages();
  messages[1].content += " " + tag;
  return { messages };
}
test("learned context pairs only verified attempts and generalizes to a fresh conversation", async (t) => {
  let pass = true;
  const { send, read, calls } = await contextSetup(t, {
    context: learnerContext,
    contextLearning: learnerConfig,
    checks: { review: () => (pass ? "accept" : "retry"), other: () => "accept" },
  });
  const preview = async () =>
    (await (await send({ mode: "learned" }, learnRequest("unseen"), {}, "/route")).json()).context
      .strong;
  assert.equal((await preview()).learning.suggested, "adaptive");
  assert.equal(calls.length, 0);
  for (const tag of ["alpha", "beta"]) {
    const body = learnRequest(tag);
    pass = true;
    await send({ mode: "full" }, body, reviewed);
    await send({ mode: "semantic" }, body);
    await send({ mode: "semantic" }, body, { "x-smartroute-check": "other" });
    pass = false;
    await send({ mode: "semantic" }, body, reviewed);
    await send({ mode: "semantic" }, body, reviewed);
    if (tag === "alpha") assert.equal((await preview()).learning.suggested, "adaptive");
  }
  const seed = await read("/context-outcomes");
  assert.equal(seed.rows.length, 1);
  assert.equal(seed.rows[0].pairs, 2);
  assert.equal(seed.rows[0].passed, 0);
  assert.equal(seed.rows[0].fullPassed, 2);
  assert.equal(seed.rows[0].regressions, 2);
  assert.doesNotMatch(JSON.stringify(seed), /alpha|beta|parcel|shipment|pharmacy/);
  const info = await preview();
  assert.equal(info.mode, "full");
  assert.equal(info.learning.baseline, "semantic");
  assert.equal(info.learning.suggested, "full");
  pass = true;
  const res = await send({ mode: "learned" }, learnRequest("unseen"), reviewed);
  assert.equal(res.status, 200);
  assert.equal(calls.at(-1).body.messages.length, semanticMessages().length);
  assert.equal(
    (await read("/receipts/" + res.headers.get("x-trace-id"))).context.strong.reason,
    "verified_quality",
  );
  assert.equal(
    (await send({ mode: "learned" }, learnRequest("x"), { "x-smartroute-check": "other" })).status,
    400,
  );
});
test("shadow suggests without changing delivery, frozen imports stay read-only and guards take precedence", async (t) => {
  const seed = {
    version: 1,
    check: "review",
    rows: [
      {
        model: "strong",
        strategy: "semantic",
        group: "semantic_match",
        pairs: 4,
        passed: 3,
        fullPassed: 3,
        regressions: 1,
        saved: 2,
      },
    ],
  };
  for (const mode of ["shadow", "frozen"]) {
    const { send, read } = await contextSetup(t, {
      context: learnerContext,
      contextLearning: { ...learnerConfig, mode, seed },
      checks: { review: () => "accept" },
    });
    const preview = async (body) =>
      (await (await send({ mode: "learned" }, body, {}, "/route")).json()).context.strong;
    const info = await preview(learnRequest("fresh"));
    assert.equal(info.mode, mode === "shadow" ? "semantic" : "full");
    assert.equal(info.learning.suggested, "full");
    const risky = learnRequest("fresh");
    risky.messages[2].content = "Correction: different drop-off location.";
    assert.equal((await preview(risky)).reason, "history_risk");
    for (const strategy of ["semantic", "full"])
      await send({ mode: strategy }, learnRequest("pair"), reviewed);
    assert.equal((await read("/context-outcomes")).rows[0].pairs, mode === "shadow" ? 5 : 4);
  }
  assert.equal(seed.rows[0].pairs, 4);
});
test("training excludes check failures and unmatched payloads and isolates clients", async (t) => {
  const clients = ["A", "B"].map((keyEnv) => ({
    keyEnv,
    allow: ["strong"],
    budgetMicros: 100000,
    contextLearning: learnerConfig,
  }));
  const cfg = providers(
    { targets: contextTargets, context: learnerContext, clients },
    { A: "first", B: "second" },
  );
  let verdict = "accept";
  const { client, ask } = await setup(t, {
    ...cfg,
    checks: {
      review: () => {
        if (verdict === "error") throw Error();
        return verdict;
      },
    },
    send: async () => usageReply({ prompt_tokens: 8, completion_tokens: 2 }),
  });
  const send = (mode, secret, temperature = 0) =>
    ask(
      { model: "strong", ...learnRequest("item"), temperature, smartroute_context: { mode } },
      { authorization: "Bearer " + secret, ...reviewed },
    );
  const rows = async (secret) =>
    (
      await (
        await fetch(client.baseURL + "/context-outcomes", {
          headers: { authorization: "Bearer " + secret },
        })
      ).json()
    ).rows;
  await send("full", "first");
  await send("semantic", "second");
  await send("semantic", "first", 1);
  for (verdict of ["stop", "error"]) await send("semantic", "first");
  assert.deepEqual(await rows("first"), []);
  assert.deepEqual(await rows("second"), []);
  verdict = "accept";
  await send("semantic", "first");
  assert.equal((await rows("first"))[0].pairs, 1);
  assert.deepEqual(await rows("second"), []);
});
test("matched improvements and savings can switch strategies without overriding a guard", async (t) => {
  const row = {
    model: "strong",
    strategy: "local",
    group: "lexical_match",
    pairs: 6,
    passed: 5,
    fullPassed: 5,
    regressions: 0,
    saved: 3,
  };
  const seed = {
    version: 1,
    check: "review",
    rows: [row, { ...row, strategy: "semantic", passed: 6, saved: 2 }],
  };
  const { send } = await contextSetup(t, {
    context: learnerContext,
    contextLearning: { ...learnerConfig, mode: "frozen", seed },
  });
  const messages = semanticMessages();
  messages.at(-1).content = "Where did the courier leave my parcel?";
  const preview = async () =>
    (await (await send({ mode: "learned" }, { messages }, {}, "/route")).json()).context.strong;
  const info = await preview();
  assert.equal(info.learning.baseline, "local");
  assert.equal(info.mode, "semantic");
  messages[1].content = "Never disclose the recipient.";
  assert.equal((await preview()).mode, "full");
  const other = await contextSetup(t);
  assert.equal((await other.send({ mode: "learned" })).status, 400);
});
test("snapshot validation rejects crossed checks, inaccessible models and inconsistent pair counts", async () => {
  const { contextLearner } = await import("../lab/context-learning.mjs");
  const row = {
    model: "strong",
    strategy: "local",
    group: "lexical_match",
    pairs: 5,
    passed: 4,
    fullPassed: 5,
    regressions: 1,
    saved: 2,
  };
  const seed = { version: 1, check: "review", rows: [row] };
  for (const invalid of [
    { ...seed, check: "other" },
    { ...seed, rows: [row, row] },
    { ...seed, rows: [{ ...row, model: "other" }] },
    { ...seed, rows: [{ ...row, regressions: 0 }] },
  ]) {
    assert.throws(() => contextLearner({ ...learnerConfig, seed: invalid }, ["strong"]));
  }
});

test("paired quality uses discordant outcomes and shrinks uncertainty with more evidence", async () => {
  const { pairedQuality } = await import("../lab/balance.mjs");
  const tied = pairedQuality({ pairs: 8, passed: 5, fullPassed: 5, regressions: 0 });
  assert.equal(tied.mean, 0);
  assert.ok(Math.abs(tied.sd - Math.sqrt(1 / 110)) < 1e-12);
  const noisy = pairedQuality({ pairs: 8, passed: 5, fullPassed: 5, regressions: 3 });
  assert.equal(noisy.ties, 2);
  assert.ok(noisy.sd > tied.sd);
  const larger = pairedQuality({ pairs: 80, passed: 50, fullPassed: 50, regressions: 30 });
  assert.ok(larger.sd < noisy.sd);
  const win = pairedQuality({ pairs: 8, passed: 7, fullPassed: 4, regressions: 1 });
  assert.deepEqual([win.wins, win.losses, win.ties, win.mean], [4, 1, 3, 0.3]);
  assert.ok(Math.abs(win.sd ** 2 - (0.6 - 0.09) / 11) < 1e-12);
});

test("balanced changes its choice with marginal price, error value and uncertainty", async () => {
  const { preferences, balance } = await import("../lab/balance.mjs");
  const base = { strategy: "local", pairs: 20, passed: 19, fullPassed: 19, regressions: 0 };
  const pick = (r, saved, opts) => balance([r], { local: saved }, 5, preferences(opts)).suggested;
  assert.equal(pick(base, 10), "full");
  assert.equal(pick(base, 200), "local");
  assert.equal(pick(base, 200, { valueMicros: 20000 }), "full");
  assert.equal(pick(base, 200, { risk: 2 }), "full");
  assert.equal(pick(base, 1000000, { maxLoss: 0 }), "full");
  assert.equal(pick({ ...base, passed: 20, fullPassed: 15 }, 0), "local");
  assert.equal(pick({ ...base, passed: 16, regressions: 3 }, 1000000), "full");
  assert.equal(pick({ ...base, pairs: 4, fullPassed: 3, passed: 4 }, 1000000), "full");
  for (const invalid of [
    { valueMicros: 0 },
    { risk: -1 },
    { risk: NaN },
    { maxLoss: 2 },
    { cost: 1 },
    null,
  ])
    assert.throws(() => preferences(invalid));
});

test("balanced can recover from one regression while legacy learned still vetoes it", async (t) => {
  const seed = {
    version: 1,
    check: "review",
    rows: [
      {
        model: "strong",
        group: "semantic_match",
        strategy: "semantic",
        pairs: 30,
        passed: 28,
        fullPassed: 22,
        regressions: 1,
        saved: 12,
      },
    ],
  };
  const { send, calls, read } = await contextSetup(t, {
    context: learnerContext,
    contextLearning: { ...learnerConfig, mode: "frozen", seed },
  });
  const preview = async (mode) =>
    (await (await send({ mode }, learnRequest("heldout"), {}, "/route")).json()).context.strong;
  assert.equal((await preview("learned")).mode, "full");
  const info = await preview("balanced");
  assert.equal(info.mode, "semantic");
  assert.equal(info.requested, "balanced");
  const score = info.learning.evidence[0];
  assert.equal(score.savedMicros, (info.before - info.after) * 5);
  assert.equal(score.losses, 1);
  assert.equal(score.wins, 7);
  assert.ok(score.utility > 0);
  assert.equal(calls.length, 0);
  const res = await send({ mode: "balanced" }, learnRequest("heldout"));
  const receipt = await read("/receipts/" + res.headers.get("x-trace-id"));
  assert.deepEqual(receipt.context.strong.learning, info.learning);
  assert.equal(calls.length, 1);
  const risky = learnRequest("heldout");
  risky.messages[1].content = "Never send this to a warehouse.";
  await send({ mode: "balanced" }, risky);
  assert.deepEqual(JSON.parse(JSON.stringify(calls.at(-1).body.messages)), risky.messages);
  assert.deepEqual(await read("/context-outcomes"), seed);
});

test("balanced cold starts keep full history, shadow stays adaptive and verification is scoped", async (t) => {
  for (const mode of ["active", "shadow"]) {
    const { send, read } = await contextSetup(t, {
      context: learnerContext,
      checks: { other: () => "accept" },
      contextLearning: { ...learnerConfig, mode },
    });
    const res = await send({ mode: "balanced" }, learnRequest("cold"));
    const info = (await read("/receipts/" + res.headers.get("x-trace-id"))).context.strong;
    assert.equal(info.mode, mode === "shadow" ? "semantic" : "full");
    assert.equal(info.learning.suggested, "full");
    assert.equal(
      (await send({ mode: "balanced" }, learnRequest("cold"), { "x-smartroute-check": "other" })).status,
      400,
    );
  }
  const { send } = await contextSetup(t);
  assert.equal((await send({ mode: "balanced" })).status, 400);
});

const sqliteOptions = { skip: Number(process.versions.node.split(".")[0]) < 22 };
test(
  "two gateways pair across SQLite connections and recover after restart",
  sqliteOptions,
  async (t) => {
    const { DatabaseSync } = await import("node:sqlite");
    const { mkdtempSync, rmSync, readFileSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const root = mkdtempSync(join(tmpdir(), "sr-check-"));
    const file = join(root, "cache.sqlite");
    const connections = new Set();
    t.after(() => {
      for (const db of connections) db.close();
      rmSync(root, { recursive: true, force: true });
    });
    const open = async () => {
      const database = new DatabaseSync(file);
      connections.add(database);
      const app = await contextSetup(t, {
        context: learnerContext,
        contextLearning: {
          ...learnerConfig,
          storage: { database, namespace: "cases", secret: "s".repeat(32) },
        },
        checks: { review: () => "accept" },
      });
      return {
        ...app,
        close: () => {
          database.close();
          connections.delete(database);
        },
      };
    };
    const a = await open(),
      b = await open();
    for (const tag of ["customerPrivateA", "customerPrivateB"]) {
      const input = learnRequest(tag);
      for (const [app, mode] of [
        [a, "semantic"],
        [b, "full"],
        [b, "semantic"],
        [a, "full"],
      ])
        assert.equal((await app.send({ mode }, input, reviewed)).status, 200);
    }
    const seed = await a.read("/context-outcomes");
    assert.equal(seed.rows[0].pairs, 2);
    assert.equal(seed.rows[0].passed, 2);
    assert.deepEqual(seed, await b.read("/context-outcomes"));
    a.close();
    b.close();
    assert.equal(readFileSync(file).includes("customerPrivate"), false);
    const c = await open();
    await c.send({ mode: "semantic" }, learnRequest("customerPrivateA"), reviewed);
    assert.deepEqual(await c.read("/context-outcomes"), seed);
    const preview = async () =>
      (await (await c.send({ mode: "learned" }, learnRequest("fresh"), {}, "/route")).json()).context
        .strong;
    assert.equal((await preview()).learning.suggested, "semantic");
    c.close();
    assert.equal((await preview()).mode, "full");
    assert.equal((await preview()).learning.unavailable, true);
    assert.equal((await c.send({ mode: "balanced" }, learnRequest("fresh"), reviewed)).status, 200);
    assert.equal((await c.read("/context-outcomes")).error, "context_storage_unavailable");
  },
);

test(
  "SQLite verdicts are atomic, bounded and isolated by owner, verifier and workload",
  sqliteOptions,
  async (t) => {
    const { DatabaseSync } = await import("node:sqlite");
    const { contextLearner } = await import("../lab/context-learning.mjs");
    const db = new DatabaseSync(":memory:");
    t.after(() => db.close());
    const open = (client = "A", check = "v1", namespace = "work") =>
      contextLearner(
        { check, mode: "active", storage: { database: db, namespace, secret: "x".repeat(32) } },
        ["strong"],
        client,
      );
    const l = open();
    const write = (applied, payload = "case") =>
      l.record({
        model: "strong",
        group: "semantic_match",
        applied,
        payload,
        passed: applied !== "local",
        saving: applied === "full" ? 0 : 0.5,
      });
    write("local");
    write("semantic");
    db.exec(
      "CREATE TRIGGER fail BEFORE INSERT ON sr_context_stats_v1 WHEN NEW.strategy='semantic' BEGIN SELECT RAISE(ABORT,'forced'); END;",
    );
    assert.throws(() => write("full"), /forced/);
    assert.equal(l.snapshot().rows.length, 0);
    db.exec("DROP TRIGGER fail");
    write("full");
    write("full");
    const rows = l.snapshot().rows;
    assert.equal(rows.length, 2);
    assert.equal(rows.find((r) => r.strategy === "local").regressions, 1);
    assert.ok(rows.every((r) => r.pairs === 1));
    for (const other of [open("B"), open("A", "v2"), open("A", "v1", "other")])
      assert.equal(other.snapshot().rows.length, 0);
    for (let i = 0; i < 513; i++) write("full", String(i));
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sr_context_pairs_v1").get().n, 512);
    assert.deepEqual(l.snapshot().rows, rows);
  },
);

test("evidence follows three links across speakers and keeps original turn order", async (t) => {
  const messages = semanticMessages();
  messages.at(-1).content = "Where is the parcel handler based?";
  messages[5].content = "The parcel is for Hana.";
  messages[10].content = "Hana works at Echo.";
  messages[15].content = "Echo contracts Lark.";
  messages[22].content = "Lark operates from Pisa.";
  const { send, calls } = await contextSetup(t, { context: learnerContext });
  const info = (await (await send({ mode: "evidence" }, { messages }, {}, "/route")).json()).context
    .strong;
  assert.equal(info.mode, "evidence");
  assert.equal(info.evidence.depth, 3);
  assert.doesNotMatch(JSON.stringify(info), /Pisa|Echo|Hana/);
  assert.equal((await send({ mode: "evidence" }, { messages })).status, 200);
  const output = calls[0].body.messages;
  assert.match(output[0].content, /Preserve all names.*\nUse the conversation/);
  assert.equal(messages[0].content, "Preserve all names.");
  assert.deepEqual(JSON.parse(JSON.stringify(output.slice(1))), [
    ...messages.slice(5, 7),
    ...messages.slice(9, 11),
    ...messages.slice(15, 17),
    ...messages.slice(21, 23),
    messages.at(-1),
  ]);
});
test("evidence keeps full history on missing names, risky revisions and encoder failures", async (t) => {
  const messages = semanticMessages();
  const { send } = await contextSetup(t, { context: learnerContext });
  const preview = async () =>
    (await (await send({ mode: "evidence" }, { messages }, {}, "/route")).json()).context.strong;
  messages.at(-1).content = "Where is Nola collecting the parcel?";
  assert.equal((await preview()).missingReferences, 1);
  messages[6].content = "Correction: use the second depot.";
  assert.equal((await preview()).reason, "history_risk");
  const bad = await contextSetup(t, { context: { ...learnerContext, embed: async () => [] } });
  const info = (
    await (await bad.send({ mode: "evidence" }, { messages: semanticMessages() }, {}, "/route")).json()
  ).context.strong;
  assert.equal(info.reason, "semantic_error");
  const plain = await contextSetup(t);
  assert.equal((await plain.send({ mode: "evidence" })).status, 400);
});

test("required evidence checks the same historical message before encoding or spending", async (t) => {
  let batches = 0;
  const { send, read, calls } = await contextSetup(t, {
    context: {
      ...learnerContext,
      embed: async (...args) => {
        batches++;
        return semanticEmbed(...args);
      },
    },
  });
  const messages = semanticMessages();
  messages[0].content = "Order A-12 arrived.";
  messages[1].content = "Order A-123 arrived.";
  messages[2].content = "The order A-12 shipped.";
  messages.at(-1).content = "Has order A-12 arrived at the pharmacy?";
  const option = {
    mode: "evidence",
    require: [
      ["A-12", "arrived"],
      ["parcel", "pharmacy"],
    ],
  };
  const before = await read("/budget");
  for (const path of ["/route", "/chat/completions"]) {
    const res = await send(option, { messages }, {}, path);
    assert.equal(res.status, 422);
    assert.deepEqual(await res.json(), { error: "missing_evidence", missing: [0] });
  }
  assert.equal(batches, 0);
  assert.equal(calls.length, 0);
  assert.deepEqual(await read("/budget"), before);
  messages[2].content = "Order Ａ-12 ARRIVED.";
  assert.equal((await send(option, { messages })).status, 200);
  assert.ok(calls[0].body.messages.some((m) => m.content === messages[2].content));
  assert.equal(Object.hasOwn(calls[0].body, "smartroute_context"), false);
  for (const require of [[], [[]], [[""]], ["one"], [["x".repeat(97)]], Array(9).fill(["x"])]) {
    assert.equal((await send({ mode: "evidence", require }, { messages })).status, 400);
  }
});
test("required evidence keeps omitted sources and treats metacharacters as literal", async (t) => {
  const { send } = await contextSetup(t, { context: learnerContext });
  const messages = semanticMessages();
  messages[1].content = "Source R.3 is available.";
  const preview = async (label) =>
    send({ mode: "evidence", require: [[label]] }, { messages }, {}, "/route");
  assert.equal((await preview("R.*")).status, 422);
  const info = (await (await preview("R.3")).json()).context.strong;
  assert.equal(info.mode, "full");
  assert.equal(info.reason, "required_evidence");
});

test("evidence extraction can preserve system instructions and abstains on unresolved branches", async (t) => {
  const { send, calls } = await contextSetup(t, { context: { ...learnerContext, grounding: false } });
  const messages = semanticMessages();
  assert.equal((await send({ mode: "evidence" }, { messages })).status, 200);
  assert.ok(calls[0].body.messages.length < messages.length);
  assert.equal(calls[0].body.messages[0].content, messages[0].content);
  const preview = async () =>
    (await (await send({ mode: "evidence" }, { messages }, {}, "/route")).json()).context.strong;
  assert.equal((await preview()).grounding, false);
  messages[5].content = "The parcel is for Arlo.";
  messages[9].content = "Arlo rents via Fern.";
  messages[13].content = "Fern works with Delta.";
  messages[17].content = "Delta employs Iris.";
  messages[21].content = "Iris lives in Lima.";
  assert.equal((await preview()).reason, "evidence_depth");
  const diffuse = await contextSetup(t, {
    context: { ...learnerContext, embed: async (texts) => texts.map(() => [1, 0]) },
  });
  messages.at(-1).content = "Where is the parcel located?";
  const result = await (await diffuse.send({ mode: "evidence" }, { messages }, {}, "/route")).json();
  assert.equal(result.context.strong.reason, "diffuse_evidence");
});

test("verified backup recovers a strong outage only with an explicit check and eligible target", async (t) => {
  const request = conversation("Calculate my refund after a partial return.");
  const headers = { "x-smartroute-check": "audit" };
  const adaptive = { order, mode: "active", verifiedFallback: true };
  const sent = [];
  let verdict = "accept";
  const { ask } = await setup(t, {
    ...providers({ targets: levels, adaptive }),
    checks: { audit: () => verdict },
    send: (model) => {
      sent.push(model);
      return model === "strong"
        ? new Response(null, { status: 503 })
        : usageReply({ prompt_tokens: 5, completion_tokens: 2 });
    },
  });
  const preview = async (model, h) => (await ask({ ...request, model }, h, "/route")).json();
  assert.deepEqual((await preview("auto", {})).candidates, ["strong"]);
  assert.deepEqual((await preview("auto", headers)).candidates, ["strong", "mid"]);
  assert.deepEqual((await preview("strong", headers)).candidates, ["strong"]);
  assert.deepEqual((await preview("local", headers)).candidates, ["small"]);
  assert.equal((await ask(request, headers)).status, 200);
  assert.deepEqual(sent, ["strong", "mid"]);
  verdict = "retry";
  assert.equal((await ask(request, headers)).status, 503);
  assert.deepEqual(sent, ["strong", "mid", "strong", "mid"]);
  assert.throws(() =>
    providers({ targets: levels, adaptive: { ...adaptive, verifiedFallback: "yes" } }),
  );
  const limited = await setup(t, {
    ...providers({ targets: levels, adaptive: { ...adaptive, maxRetryInputTokens: 0 } }),
    checks: { audit: () => "retry" },
  });
  assert.deepEqual((await (await limited.ask(request, headers, "/route")).json()).candidates, [
    "strong",
  ]);
});

test("a verifier can request a second model or stop the verified backup", async (t) => {
  for (const [verdict, status] of [
    ["retry", 200],
    ["stop", 502],
  ]) {
    const sent = [];
    const { ask } = await setup(t, {
      ...providers({ targets: levels, adaptive: { order, mode: "active", verifiedFallback: true } }),
      checks: { audit: ({ model }) => (model === "strong" ? verdict : "accept") },
      requiredCheck: "audit",
      send: (model) => {
        sent.push(model);
        return usageReply({ prompt_tokens: 5, completion_tokens: 2 });
      },
    });
    const result = await ask(conversation("Calculate my refund after a partial return."));
    assert.equal(result.status, status);
    assert.deepEqual(sent, verdict === "stop" ? ["strong"] : ["strong", "mid"]);
  }
});
