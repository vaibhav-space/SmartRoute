// Live fixed-input Gemini experiment. Only generated support histories leave this machine.
import { createGateway } from "smartroute/gateway";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { writeFileSync } from "node:fs";
import assert from "node:assert/strict";
const token = (process.env.CONTEXT_CLIENT = randomUUID());
const targets = [
  ["gemini-3.1-flash-lite", 0.25, 1.5],
  ["gemini-3.5-flash-lite", 0.3, 2.5],
].map(([model, inputPrice, outputPrice]) => ({
  id: model,
  model,
  inputPrice,
  outputPrice,
  maxOutputTokens: 512,
  contextWindow: 32768,
  apiKeyEnv: "GEMINI_API_KEY",
  baseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
}));
const [writer, dest] = targets.map((t) => t.id);
const cases = [
  [
    "reference",
    "Our dispatch reference for the Bristol event is JUNIPER-81.",
    "What is the dispatch reference for Bristol?",
    "JUNIPER-81",
  ],
  [
    "correction",
    "The original meeting room was Cedar. We moved the meeting to Willow instead.",
    "Which meeting room is currently confirmed?",
    "Willow",
  ],
  [
    "constraint",
    "For my team, never choose the overnight service. We approved ground shipping only.",
    "Which shipping service did my team approve?",
    "ground",
  ],
];
const server = createGateway({
  targets,
  clients: [{ keyEnv: "CONTEXT_CLIENT", allow: [writer, dest], budgetMicros: 100000 }],
  context: { targets: [dest], summarizer: writer, keepTurns: 1, maxSummaryTokens: 56 },
  checks: { forceSwitch: ({ model }) => (model === writer ? "retry" : "accept") },
  deadlineMs: 60000,
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const url = "http://127.0.0.1:" + server.address().port + "/v1/";
async function request(path, body, force = false) {
  const r = await fetch(url + path, {
    method: body ? "POST" : "GET",
    headers: {
      authorization: "Bearer " + token,
      ...(force ? { "x-smartroute-check": "forceSwitch" } : {}),
    },
    body: JSON.stringify(body),
  });
  return { status: r.status, data: await r.json(), trace: r.headers.get("x-trace-id") };
}
const rows = [];
try {
  for (const [i, [id, fact, question, expected]] of cases.entries()) {
    const messages = [
      {
        role: "system",
        content:
          "Use the conversation to answer the latest question. Respond with only the requested name, service or identifier. If unknown say UNKNOWN.",
      },
      { role: "user", content: fact },
      { role: "assistant", content: "I have noted that decision." },
    ];
    const cities = [
      "Lyon",
      "Paris",
      "Belfast",
      "Bath",
      "Leeds",
      "Oxford",
      "Rome",
      "Berlin",
      "Madrid",
      "New York",
      "Pune",
      "Mumbai",
    ];
    for (let j = 0; j < cities.length; j++) {
      messages.push(
        {
          role: "user",
          content:
            "Review the following warehouse notes for " +
            cities[j] +
            ". " +
            Array.from(
              { length: 10 },
              (_, k) =>
                "Batch " +
                (100 + j * 10 + k) +
                " contains " +
                (12 + k) +
                " displays, with " +
                (k % 4) +
                " in repair. The stock count was recorded at loading bay " +
                (j + 1) +
                ".",
            ).join(" "),
        },
        { role: "assistant", content: "I have recorded the inventory for " + cities[j] + "." },
      );
    }
    messages.push({ role: "user", content: question });
    const modes = ["full", "auto", "manual"];
    for (let j = 0; j < (i !== 1 ? 4 : 3); j++) {
      const force = j === 3;
      const mode = force ? "auto" : modes[(j + i) % 3];
      const body = {
        model: force ? "eco" : dest,
        messages,
        temperature: 0,
        max_tokens: 96,
        smartroute_context: mode === "manual" ? { mode, summary: fact } : { mode },
      };
      if (mode === "auto") {
        const preview = await request("route", body, force);
        const info = preview.data.context?.[dest];
        if (id === "constraint") assert.equal(info?.reason, "explicit_constraint");
        else if (info?.mode !== "auto")
          throw Error("No summary planned " + JSON.stringify(info ?? preview.status));
      }
      const res = await request("chat/completions", body, force);
      if (!res.trace) throw Error("Gateway returned " + res.status);
      const { data: r } = await request("receipts/" + res.trace);
      const c = r.context?.[dest],
        a = r.attempts?.at(-1);
      if (!a) throw Error("No receipt for " + id + " " + res.status);
      const answer = res.data.choices?.[0]?.message?.content?.trim() ?? "";
      const row = {
        id,
        forcedSwitch: force || undefined,
        attempts: force ? r.attempts : undefined,
        mode,
        applied: c?.mode ?? "full",
        reason: c?.reason,
        status: res.status,
        answer,
        passed:
          res.status === 200 &&
          (id === "constraint"
            ? /^ground( shipping)?\.?$/i.test(answer)
            : answer.toLowerCase().replace(/\.$/, "") === expected.toLowerCase()),
        ms: r.ms,
        summaryMs: c?.ms,
        summaryInput: c?.inputTokens,
        summaryOutput: c?.outputTokens,
        answerInput: a.inputTokens,
        answerOutput: a.outputTokens,
        costMicros: r.spentMicros,
      };
      rows.push(row);
      console.log(JSON.stringify(row));
    }
  }
  const { data: budget } = await request("budget");
  assert.equal(budget.reservedMicros, 0);
  assert.equal(
    rows.reduce((s, row) => s + row.costMicros, 0),
    budget.spentMicros,
  );
  writeFileSync(
    "context.local.json",
    JSON.stringify({ recorded: new Date().toISOString(), writer, dest, rows, budget }, null, 2) + "\n",
  );
  assert.deepEqual(
    rows.find((r) => r.forcedSwitch).attempts.map((a) => a.model),
    [writer, dest],
  );
  assert.ok(
    rows.some((r) => r.applied === "auto" && r.status === 200),
    "No successful automatic compression",
  );
} finally {
  await server.drain();
}
