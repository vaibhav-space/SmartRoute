import { schema, questions } from "./questions.mjs";
import { hash } from "../workload.mjs";
export async function generate(model, id) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw Error("Set GEMINI_API_KEY");
  const limit = 384;
  const prompt = schema + "\n" + questions[id - 1];
  if (!Number.isSafeInteger(id) || !questions[id - 1] || Buffer.byteLength(prompt) > 510)
    throw Error("Invalid question");
  const start = performance.now();
  const r = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent",
    {
      method: "POST",
      signal: AbortSignal.timeout(60000),
      redirect: "error",
      headers: { "x-goog-api-key": key, "content-type": "application/json" },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0,
          maxOutputTokens: limit,
          thinkingConfig: { thinkingLevel: "minimal" },
        },
      }),
    },
  );
  if (!r.ok) throw Error("Gemini HTTP " + r.status);
  const b = await r.json();
  const c = b.candidates[0],
    answer =
      c.content?.parts
        ?.filter((p) => !p.thought)
        .map((p) => p.text)
        .join("") ?? "";
  const input = b.usageMetadata.promptTokenCount,
    output = b.usageMetadata.totalTokenCount - input;
  if (!Number.isInteger(output) || output < 0) throw Error();
  const row = {
    id,
    model,
    revision: b.modelVersion,
    promptHash: hash(prompt),
    answer,
    finish: c.finishReason,
    input,
    output,
    ms: Math.round(performance.now() - start),
    at: new Date().toISOString(),
  };
  return row;
}
