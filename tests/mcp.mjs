import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { gateway } from "../lab/gateway.mjs";
import { accounts } from "../lab/accounts.mjs";
import { defaults } from "../lab/targets.mjs";

export async function connect(url, key, flags = []) {
  const client = new Client({ name: "integration", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["bin/smartroute.mjs", "mcp", ...flags],
    env: { SMARTROUTE_URL: url, SMARTROUTE_CLIENT_KEY: key },
  });
  await client.connect(transport);
  return client;
}
test("official MCP client negotiates stdio, separates preview from paid tools and reads receipts", async (t) => {
  const server = gateway({
    identify: accounts(
      [{ keyEnv: "KEY", allow: defaults.map((t) => t.id), budgetMicros: 5000, learning: "shadow" }],
      defaults,
      { KEY: "client" },
    ),
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server.close());
  const url = "http://127.0.0.1:" + server.address().port + "/v1";
  const reader = await connect(url, "client");
  t.after(() => reader.close());
  const call = async (c, name, args = {}) =>
    JSON.parse((await c.callTool({ name, arguments: args })).content[0].text);
  assert.ok(!(await reader.listTools()).tools.some((t) => t.name === "ask_model"));
  await assert.rejects(reader.callTool({ name: "ask_model", arguments: { prompt: "hello" } }));
  await assert.rejects(reader.callTool({ name: "get_receipt", arguments: { traceId: "bad" } }));
  const preview = await call(reader, "preview_route", { prompt: "hello" });
  assert.ok(preview.candidates.length);
  assert.equal((await call(reader, "get_budget")).attempts, 0);
  const writer = await connect(url, "client", ["--allow-inference", "--allow-feedback"]);
  t.after(() => writer.close());
  const { traceId } = await call(writer, "ask_model", { prompt: "hello" });
  const receipt = await call(reader, "get_receipt", { traceId });
  assert.equal(receipt.attempts.length, 1);
  await assert.rejects(reader.callTool({ name: "rate_answer", arguments: { traceId, passed: true } }));
  assert.ok((await call(writer, "rate_answer", { traceId, passed: true })).accepted);
  assert.equal((await call(reader, "get_outcomes")).rows[0].samples, 1);

  assert.equal((await call(reader, "get_budget")).spentMicros, receipt.spentMicros);
});
