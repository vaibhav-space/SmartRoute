import { trainPairRouter } from "../../lab/server.mjs";
import { loadModel } from "../semantic/model.mjs";
import { grade } from "../../lab/workload.mjs";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { cases, ids } from "./cases.mjs";
export async function router() {
  const fixture = readFileSync("fixtures/gemini.jsonl", "utf8").trim().split("\n").map(JSON.parse);
  assert.ok(cases.every((c) => !fixture.some((r) => r.prompt === c.prompt)));
  const model = await loadModel();
  const pair = await trainPairRouter({
    weak: ids[0],
    strong: ids[1],
    rows: fixture
      .filter((r) => ids.includes(r.model))
      .map((r) => ({ ...r, passed: grade(r, r.answer) })),
    embed: async (text) => (await model(text, { pooling: "mean", normalize: true })).data,
  });
  assert.equal(pair.samples, 15);
  return { pair, model };
}
