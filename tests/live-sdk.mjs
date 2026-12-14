// Explicit opt-in. 3 live calls, no SDK retries or fallback to another provider.
import OpenAI from "openai";
import { gateway, gemini } from "../lab/gateway.mjs";
import { once } from "node:events";
import assert from "node:assert/strict";
const server = gateway({
  send: gemini(process.env.GEMINI_API_KEY),
  deadline: 60000,
  onTrace: (r) =>
    console.log(
      r.resourceSpans[0].scopeSpans[0].spans.map((s) => s.attributes.map((a) => a.value.stringValue)),
    ),
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const client = new OpenAI({
  baseURL: "http://127.0.0.1:" + server.address().port + "/v1",
  apiKey: "local-only",
  maxRetries: 0,
});
const model = "gemini-3.5-flash-lite";
try {
  const stream = await client.chat.completions.create({
    model,
    stream: true,
    messages: [{ role: "user", content: "Return the word READY." }],
  });
  let answer = "";
  for await (const c of stream) answer += c.choices[0]?.delta?.content ?? "";
  assert.match(answer, /READY/i);
  const messages = [
    {
      role: "user",
      content: "Use lookup to get the status of order AB-12. Then report its status as one word.",
    },
  ];
  const tools = [
    {
      type: "function",
      function: {
        name: "lookup",
        description: "Get status of an order",
        parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
      },
    },
  ];
  const req = await client.chat.completions.create({ model, messages, tools, tool_choice: "required" });
  const msg = req.choices[0].message;
  const call = msg.tool_calls[0];
  assert.equal(call.function.name, "lookup");
  assert.deepEqual(JSON.parse(call.function.arguments), { id: "AB-12" });
  const response = await client.chat.completions.create({
    model,
    messages: [
      ...messages,
      msg,
      { role: "tool", tool_call_id: call.id, content: '{"status":"shipped"}' },
    ],
    tools,
  });
  assert.match(response.choices[0].message.content, /shipped/i);
  console.log("Live SDK stream and tool round trip passed");
} catch (e) {
  console.log(e.name, e.status, e.code);
  process.exitCode = 1;
} finally {
  server.close();
}
