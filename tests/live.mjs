import { gateway, gemini } from "../lab/gateway.mjs";
import { task, instruction, grade } from "../lab/workload.mjs";
import { once } from "node:events";
const s = gateway({
  send: gemini(process.env.GEMINI_API_KEY),
  onTrace: (t) =>
    console.log(
      t.resourceSpans[0].scopeSpans[0].spans.map((s) => s.attributes.map((a) => a.value.stringValue)),
    ),
});
s.listen(0, "127.0.0.1");
await once(s, "listening");
try {
  const r = await fetch("http://127.0.0.1:" + s.address().port + "/v1/chat/completions", {
    method: "POST",
    body: JSON.stringify({
      messages: [{ role: "user", content: instruction + "\n" + task(0).prompt }],
      response_format: { type: "json_object" },
    }),
  });
  const b = await r.json();
  const pass = grade(task(0), b.choices?.[0]?.message.content);
  console.log(r.status, pass);
  if (!pass) process.exitCode = 1;
} finally {
  s.close();
}
