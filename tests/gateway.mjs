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
