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
