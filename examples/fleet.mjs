// Run from a checkout after npm ci. Node 22.13+. Live mode sends one short prompt.
import { createServer } from "node:http";
import { once } from "node:events";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { discover, createGateway } from "smartroute/gateway";
import { ledger } from "../lab/ledger.mjs";
import { grade, rates } from "../lab/workload.mjs";

const live = process.argv.includes("--live");
const directory = mkdtempSync(join(tmpdir(), "sr-fleet-"));
const servers = [],
  connections = [];
const key = (process.env.FLEET_CLIENT = randomUUID());
const token = (process.env.FLEET_COORDINATOR = randomUUID());
const ids = ["gemini-3.1-flash-lite", "gemini-3.5-flash-lite"];
const recorded = readFileSync(new URL("../fixtures/gemini.jsonl", import.meta.url), "utf8")
  .trim()
  .split("\n")
  .map(JSON.parse)
  .filter((r) => r.split === "train" && ids.includes(r.model));
async function listen(s) {
  servers.push(s);
  s.listen(0, "127.0.0.1");
  await once(s, "listening");
  return "http://127.0.0.1:" + s.address().port;
}
function replayServer() {
  return createServer(async (req, res) => {
    if (req.url === "/v1/models") return res.end(JSON.stringify({ data: ids.map((id) => ({ id })) }));
    let raw = "";
    for await (const chunk of req) raw += chunk;
    const { messages, model } = JSON.parse(raw);
    const row = recorded.find((r) => r.model === model && r.prompt === messages[0].content);
    if (!row) {
      res.writeHead(404);
      return res.end();
    }
    res.end(
      JSON.stringify({
        model,
        choices: [{ message: { content: row.answer, role: "assistant" }, finish_reason: "stop" }],
        usage: { prompt_tokens: row.input, completion_tokens: row.output },
      }),
    );
  });
}
async function connect(url) {
  const client = new Client({ name: "smartroute-fleet", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["bin/smartroute.mjs", "mcp", "--allow-inference", "--allow-feedback"],
    env: { SMARTROUTE_URL: url + "/v1", SMARTROUTE_CLIENT_KEY: key },
  });
  await client.connect(transport);
  connections.push(client);
  return async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args });
    if (r.isError) throw Error(r.content[0].text);
    return JSON.parse(r.content[0].text);
  };
}
try {
  const url =
    (await listen(
      ledger({
        path: join(directory, "fleet.sqlite"),
        token,
        limits: { assistant: live ? 1000 : 20000 },
      }),
    )) + "/ledger";
  const config = await discover(
    live
      ? {
          baseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
          apiKeyEnv: "GEMINI_API_KEY",
        }
      : { baseURL: (await listen(replayServer())) + "/v1" },
  );
  // Start with the newer model first so shadow mode can challenge that default.
  const targets = ids
    .slice()
    .reverse()
    .map((id) => {
      const t = config.targets.find((t) => t.model.replace(/^models\//, "") === id);
      if (!t) throw Error("Required model unavailable: " + id);
      return { ...t, id, model: id, inputPrice: rates[id][0], outputPrice: rates[id][1] };
    });
  const clients = [
    {
      keyEnv: "FLEET_CLIENT",
      allow: ids,
      learning: "shadow",
      minimum: 3,
      ledger: { url, account: "assistant", keyEnv: "FLEET_COORDINATOR" },
    },
  ];
  const first = await connect(
    await listen(
      createGateway({ targets, clients: [{ ...clients[0], learning: "active" }], deadlineMs: 60000 }),
    ),
  );
  const second = await connect(await listen(createGateway({ targets, clients })));
  console.log(
    live ? "Live Gemini" : "Offline Gemini replay",
    targets.map((t) => t.id),
  );
  const items = live
    ? [{ prompt: "Copy the order ID AB-713. Reply with just the ID.", model: ids[0] }]
    : recorded;
  const preview = {
    prompt: live
      ? items[0].prompt
      : "Sum the net total of 4 units at 146 cents each, after a 17% discount rounded DOWN on each unit’s discount, plus 39 cents shipping once.",
  };
  const before = await second("preview_route", preview);
  for (const task of items) {
    const { answer, traceId } = await first("ask_model", { model: task.model, prompt: task.prompt });
    const passed = live ? answer.trim() === "AB-713" : grade(task, answer);
    const receipt = await first("get_receipt", { traceId });
    assert.equal(receipt.model, task.model);
    assert.ok((await first("rate_answer", { traceId, passed })).accepted);
    if (live) {
      console.log({ passed, receipt });
      assert.ok(passed);
    }
  }
  const budget = await second("get_budget");
  const outcomes = await second("get_outcomes");
  const after = await second("preview_route", preview);
  assert.equal(budget.attempts, items.length);
  assert.equal(budget.reservedMicros, 0);
  assert.equal(
    outcomes.rows.reduce((n, r) => n + r.samples, 0),
    items.length,
  );
  console.log("Second replica", budget);
  console.table(outcomes.rows);
  assert.ok(before.learning.scores.every((s) => !s.samples));
  console.log("Shadow comparison", after.taskType, after.learning);
  if (!live) {
    assert.notEqual(after.learning.baseline, after.learning.suggested);
    assert.equal(after.candidates[0], after.learning.baseline);
    const active = await first("preview_route", preview);
    assert.equal(active.candidates[0], after.learning.suggested);
    console.log("Active choice", active.candidates[0]);
  }
} finally {
  for (const c of connections) await c.close();
  for (const s of servers.reverse()) {
    s.closeAllConnections();
    await new Promise((r) => s.close(r));
  }
  rmSync(directory, { recursive: true, force: true });
}
