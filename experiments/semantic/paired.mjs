import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { history, scenarios } from "./heldout.mjs";
import { train, models, fingerprint } from "./train-context.mjs";
import { contextPolicy, contextPlan } from "../../lab/context.mjs";
import { contextLearner } from "../../lab/context-learning.mjs";
import { plan } from "../../lab/targets.mjs";
import { profile } from "../../lab/profile.mjs";
export const modes = ["full", "local", "semantic", "adaptive", "learned", "balanced"];
export const targets = models.map((model, i) => ({
  id: model,
  model,
  inputPrice: i ? 0.3 : 0.25,
  outputPrice: i ? 2.5 : 1.5,
  maxOutputTokens: 512,
  contextWindow: 32768,
  apiKeyEnv: "GEMINI_API_KEY",
  baseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
}));
export const settings = { risk: 1, maxLoss: 0.1, valueMicros: 2500 };
export const digest = (model, body) =>
  createHash("sha256")
    .update(JSON.stringify({ model, ...body }))
    .digest("hex");
export async function frozen() {
  const { seed, seen, questions } = await train(true);
  assert.equal(seen.size, 108);
  assert.deepEqual(
    seed,
    JSON.parse(readFileSync(new URL("../../reports/balanced-training.json", import.meta.url), "utf8")),
  );
  for (const i of scenarios.keys()) {
    const hash = fingerprint(history(i)),
      q = scenarios[i][1].trim().toLowerCase();
    assert.ok(!seen.has(hash) && !questions.has(q));
    seen.add(hash);
    questions.add(q);
  }
  return { check: seed.check, mode: "frozen", minimum: 5, tradeoff: settings, seed };
}
export async function manifest(embed) {
  const learner = contextLearner(await frozen(), models);
  const policy = contextPolicy({ targets: models, keepTurns: 1, embed }, targets);
  const rows = [];
  for (const i of scenarios.keys()) {
    const model = models[i % 2],
      messages = history(i);
    const outbound = { messages, max_tokens: 64, temperature: 0 };
    const body = { ...outbound, model };
    const route = plan({
      body,
      prompt: messages.map((m) => m.content).join("\n"),
      targets,
      breaker: { isAvailable: () => true },
    });
    route.profile = profile(route, body);
    const retrieval = { signal: new AbortController().signal, timeout: 1000 };
    for (const mode of modes) {
      const { messages: chosen, info } = await contextPlan({
        learner,
        policy,
        model,
        option: { mode },
        outbound,
        route,
        targets,
        retrieval,
      });
      assert.ok(!["semantic_timeout", "semantic_error"].includes(info.reason));
      delete info.retrievalMs;
      rows.push({
        i,
        model,
        mode,
        hash: digest(model, { ...outbound, messages: chosen ?? messages }),
        info,
      });
    }
  }
  return rows;
}
