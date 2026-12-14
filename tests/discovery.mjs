import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { discover, createGateway } from "smartroute/gateway";
async function listen(t, s) {
  s.listen(0, "127.0.0.1");
  await once(s, "listening");
  t.after(() => {
    s.closeAllConnections();
    s.close();
  });
  return "http://127.0.0.1:" + s.address().port + "/v1";
}
test("discover and use a server without sending keys into the generated config", async (t) => {
  process.env.SR_TEST_KEY = "test-only-credential";
  t.after(() => delete process.env.SR_TEST_KEY);
  const urls = [];
  const baseURL = await listen(
    t,
    createServer(async (req, res) => {
      urls.push(req.url);
      if (req.headers.authorization !== "Bearer test-only-credential") {
        res.writeHead(401);
        return res.end();
      }
      if (req.url === "/v1/models")
        return res.end(
          JSON.stringify({
            data: [
              { id: "org/model", max_model_len: 8192 },
              { id: "org/model" },
              { id: "org/other:cloud" },
            ],
          }),
        );
      let text = "";
      for await (const chunk of req) text += chunk;
      res.end(
        JSON.stringify({
          model: JSON.parse(text).model,
          choices: [{ message: { content: "ok" }, finish_reason: "stop" }],
        }),
      );
    }),
  );
  const config = await discover({ baseURL, apiKeyEnv: "SR_TEST_KEY" });
  assert.equal(config.targets.length, 1);
  assert.equal(config.targets[0].contextWindow, 8192);
  assert.ok(!JSON.stringify(config).includes("test-only-credential"));
  const url = await listen(t, createGateway(config));
  const r = await fetch(url + "/chat/completions", {
    method: "POST",
    body: JSON.stringify({ model: "local", messages: [{ role: "user", content: "hi" }] }),
  });
  assert.equal((await r.json()).model, "org/model");
  assert.deepEqual(urls, ["/v1/models", "/v1/chat/completions"]);
});
test("Ollama tags are deduplicated and cloud entries excluded", async (t) => {
  const baseURL = await listen(
    t,
    createServer((req, res) =>
      res.end(
        JSON.stringify({
          models:
            req.url === "/api/tags"
              ? [{ name: "a:1" }, { name: "b", remote_host: "remote" }, { name: "a:1" }]
              : [],
        }),
      ),
    ),
  );
  const { targets } = await discover({ baseURL, format: "ollama" });
  assert.deepEqual(
    targets.map((t) => t.model),
    ["a:1"],
  );
  assert.equal(targets[0].baseURL, baseURL);
});
test("discovery rejects plaintext remote URLs and missing credentials before making requests", async () => {
  await assert.rejects(discover({ baseURL: "http://example.org/v1" }), /HTTPS/);
  await assert.rejects(discover({ apiKeyEnv: "MISSING_DISCOVERY_KEY" }), /credential/);
});
