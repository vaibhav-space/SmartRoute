// Offline after the initial model download. No provider keys or inference requests.
import { loadModel } from "./model.mjs";
import { readFileSync } from "node:fs";
import { once } from "node:events";
import assert from "node:assert/strict";
import { createGateway, trainPairRouter } from "../../lab/server.mjs";
import { grade, rates } from "../../lab/workload.mjs";
const [weak, strong] = Object.keys(rates);
const rows = readFileSync(new URL("../../fixtures/gemini.jsonl", import.meta.url), "utf8")
  .trim()
  .split("\n")
  .map(JSON.parse)
  .filter((r) => [weak, strong].includes(r.model))
  .map((r) => ({ ...r, passed: grade(r, r.answer) }));
const model = await loadModel();
const embed = async (text) => (await model(text, { pooling: "mean", normalize: true })).data;
const similarity = Number(process.env.SIMILARITY ?? 0.75);
const pair = await trainPairRouter({ weak, strong, rows, embed, similarity });
assert.equal(pair.samples, 15);
console.log("Minimum cosine similarity", similarity);
const targets = [weak, strong].map((id) => ({
  id,
  model: id,
  baseURL: "http://127.0.0.1:1/v1",
  contextWindow: 8192,
  maxOutputTokens: 256,
  inputPrice: rates[id][0],
  outputPrice: rates[id][1],
}));
const server = createGateway({ targets, adaptive: { order: [weak, strong], mode: "active", pair } });
server.listen(0, "127.0.0.1");
await once(server, "listening");
try {
  async function preview(content) {
    const response = await fetch("http://127.0.0.1:" + server.address().port + "/v1/route", {
      method: "POST",
      body: JSON.stringify({ model: "auto", messages: [{ role: "user", content }] }),
    });
    assert.equal(response.status, 200);
    return response.json();
  }
  const results = [];
  for (const a of rows.filter((r) => r.split === "test" && r.model === weak)) {
    const b = rows.find((r) => r.split === "test" && r.model === strong && r.prompt === a.prompt);
    assert.ok(b);
    const route = await preview(a.prompt);
    assert.notEqual(route.adaptive.prediction?.decision, "unavailable");
    const chosen = route.candidates[0] === weak ? a : b;
    results.push({
      id: a.id,
      weak: a,
      strong: b,
      cold: route.adaptive.first === weak ? a : b,
      chosen,
      reason: route.adaptive.reason,
    });
  }
  assert.equal(results.length, 15);
  console.log("Matched training prompts", pair.samples);
  console.table(
    results.map((r) => ({ id: r.id, first: r.chosen.model, reason: r.reason, passed: r.chosen.passed })),
  );
  console.table(
    ["weak", "strong", "cold", "chosen"].map((policy) => ({
      policy,
      passed: results.filter((r) => r[policy].passed).length,
      usd: results.reduce((n, r) => n + r[policy].usd, 0).toFixed(7),
    })),
  );
  for (const prompt of [
    "I don't remember if AB-355 or AB-356 shipped. Ask me which one before you track it.",
    "I forgot which of my two orders shipped. Please ask me to confirm before tracking either.",
    "How do I grow rosemary indoors?",
  ]) {
    const r = await preview(prompt);
    console.log(prompt, r.adaptive.prediction ?? r.adaptive.reason);
  }
} finally {
  await server.drain();
  await model.dispose();
}
