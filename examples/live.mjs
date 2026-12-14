// Fixed public prompts only. No browser receives a provider credential.
import { createGateway } from "smartroute/gateway";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import { task, grade, rates, instruction } from "../lab/workload.mjs";

const key = (process.env.DEMO_CLIENT = randomUUID());
const ids = Object.keys(rates).slice(0, 2);
const cases = [task(19), task(0), task(8)];
const targets = ids.map((id) => ({
  id,
  model: id,
  baseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
  apiKeyEnv: "GEMINI_API_KEY",
  contextWindow: 4096,
  maxOutputTokens: 256,
  inputPrice: rates[id][0],
  outputPrice: rates[id][1],
  json: true,
}));
const checks = Object.fromEntries(
  cases.map((item) => [item.id, ({ message }) => (grade(item, message.content) ? "accept" : "retry")]),
);
const server = createGateway({
  targets,
  clients: [{ keyEnv: "DEMO_CLIENT", allow: ids, budgetMicros: 6000 }],
  deadlineMs: 60000,
  checks,
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
async function request(path, body, check) {
  const res = await fetch("http://127.0.0.1:" + server.address().port + "/v1/" + path, {
    method: body ? "POST" : "GET",
    headers: { authorization: "Bearer " + key, ...(check ? { "x-smartroute-check": check } : {}) },
    body: JSON.stringify(body),
  });
  return { status: res.status, data: await res.json(), trace: res.headers.get("x-trace-id") };
}
try {
  const runs = [];
  for (const item of cases) {
    const body = {
      model: "eco",
      max_tokens: 192,
      temperature: 0,
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: instruction },
        { role: "user", content: item.prompt },
      ],
    };
    const preview = await request("route", body, item.id);
    assert.equal(preview.status, 200);
    console.log(item.id, item.prompt, "\n", preview.data.candidates.join(" → "));
    const result = await request("chat/completions", body, item.id);
    const receipt = (await request("receipts/" + result.trace)).data;
    const answer = result.data.choices?.[0].message.content;
    if (result.status === 200) assert.ok(grade(item, answer));
    else if (result.data.error?.code !== "no_verified_answer")
      throw Error("Gateway returned " + result.status + " " + result.data.error?.code);
    console.table(receipt.attempts);
    console.log(answer ?? "Withheld", receipt.ms + "ms");
    runs.push({
      id: item.id,
      question: item.prompt,
      expected: item.expected,
      answer: answer ? JSON.parse(answer) : null,
      receipt,
    });
  }
  const budget = (await request("budget")).data;
  assert.equal(budget.reservedMicros, 0);
  assert.equal(
    budget.spentMicros,
    runs.reduce((sum, r) => sum + r.receipt.spentMicros, 0),
  );
  assert.ok(runs.some((r) => r.answer));
  const report = { recorded: new Date().toISOString(), instruction, runs, budget };
  writeFileSync("run.local.json", JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
  console.log("Saved run.local.json", budget);
} finally {
  await server.drain();
}
