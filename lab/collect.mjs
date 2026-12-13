import { task, instruction, models, grade, usd, hash, rates } from "./workload.mjs";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
const key = process.env.GEMINI_API_KEY;
if (!key) throw Error("Set GEMINI_API_KEY in your environment");
const file = process.env.SMARTROUTE_CAPTURE ?? "fixtures/trial.local.jsonl";
const prior = existsSync(file)
  ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse)
  : [];
const count = Number(process.argv[2] ?? 30);
if (!Number.isInteger(count) || count < 1 || count > 200) throw Error("Use 1–200 cases");
const limit = 128;
const planned = Array.from({ length: count }, (_, i) => task(i));
const reserve = planned.reduce((sum, t) => sum + models.reduce((s, m) => s + usd(m, 512, limit), 0), 0);
console.log({ tasks: count, reservedUSD: reserve });
if (reserve > 0.1) throw Error("Trial estimate exceeds $0.10");
const disabled = new Set();
for (const t of planned) {
  if (models.every((m) => disabled.has(m) || prior.some((r) => r.id === t.id && r.model === m)))
    continue;
  const prompt = instruction + "\n" + t.prompt;
  if (Buffer.byteLength(prompt) > 480) throw Error("Input above trial limit");
  for (const model of models) {
    if (process.argv[3] && process.argv[3] !== model) continue;
    if (disabled.has(model) || prior.some((r) => r.id === t.id && r.model === model)) continue;
    const start = performance.now();
    try {
      const r = await fetch(
        "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent",
        {
          method: "POST",
          redirect: "error",
          signal: AbortSignal.timeout(16000),
          headers: { "content-type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0,
              maxOutputTokens: limit,
              responseMimeType: "application/json",
              thinkingConfig: { thinkingLevel: "minimal" },
            },
          }),
        },
      );
      if (!r.ok) {
        console.warn(model, r.status);
        disabled.add(model);
        continue;
      }
      const body = await r.json();
      const answer =
        body.candidates?.[0]?.content?.parts
          ?.filter((p) => !p.thought)
          .map((p) => p.text)
          .join("") ?? "";
      const { promptTokenCount: input, totalTokenCount: total } = body.usageMetadata;
      if (!Number.isInteger(input) || !Number.isInteger(total) || total < input) throw Error();
      const output = total - input;
      const row = {
        ...t,
        model,
        revision: body.modelVersion,
        source: "gemini",
        runAt: new Date().toISOString(),
        promptHash: hash(prompt),
        catalogHash: hash(rates),
        answer,
        pass: grade(t, answer),
        input,
        output,
        ms: Math.round(performance.now() - start),
        usd: usd(model, input, output),
      };
      appendFileSync(file, JSON.stringify(row) + "\n");
      console.log(t.id, model, row.pass, row.ms);
      if (input > 512 || output > limit) disabled.add(model);
    } catch {
      console.warn(model, "request failed");
      disabled.add(model);
    }
  }
  if (disabled.has(process.argv[3]) || disabled.size === models.length) break;
  await delay(13000);
}
