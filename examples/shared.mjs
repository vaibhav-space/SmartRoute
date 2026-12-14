// Explicit paid example: send one short prompt concurrently through the public gateway.
import { createGateway } from "smartroute/gateway";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const { targets } = JSON.parse(readFileSync(new URL("./providers.json", import.meta.url)));
process.env.DEMO_CLIENT_TOKEN = randomUUID();
const headers = {
  "content-type": "application/json",
  authorization: "Bearer " + process.env.DEMO_CLIENT_TOKEN,
  "x-smartroute-cache": "use",
};
const server = createGateway({
  targets: targets.filter((t) => t.id === "flash"),
  clients: [{ allow: ["flash"], keyEnv: "DEMO_CLIENT_TOKEN", budgetMicros: 1000, cacheSeconds: 30 }],
  deadlineMs: 60000,
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const base = "http://127.0.0.1:" + server.address().port + "/v1";
const body = JSON.stringify({
  model: "auto",
  temperature: 0,
  max_tokens: 128,
  messages: [
    { role: "user", content: "What city is the capital of Japan? Reply with only the city name." },
  ],
});
async function get(path, options = {}) {
  const response = await fetch(base + path, { headers, ...options });
  if (!response.ok) throw Error("Gateway HTTP " + response.status);
  return response;
}
try {
  const request = () => get("/chat/completions", { method: "POST", body });
  const preview = await (await get("/route", { method: "POST", body })).json();
  console.log("Preview", preview);
  const responses = await Promise.all(Array.from({ length: 10 }, request));
  const first = responses.find((r) => r.headers.get("x-smartroute-cache") === "miss");
  assert.ok(first);
  for (const r of responses) assert.match((await r.json()).choices[0].message.content, /tokyo/i);
  console.log(
    "Cache decisions",
    responses.map((r) => r.headers.get("x-smartroute-cache")),
  );
  const receipt = await (await get("/receipts/" + first.headers.get("x-trace-id"))).json();
  const ledger = await (await get("/budget")).json();
  assert.equal(ledger.attempts, 1);
  assert.equal(receipt.spentMicros, ledger.spentMicros);
  console.log({ receipt, ledger });
} finally {
  server.close();
}
