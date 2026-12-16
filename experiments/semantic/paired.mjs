import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import * as heldout from "./heldout.mjs";
import * as chains from "./chains.mjs";
import { train, models, fingerprint } from "./train-context.mjs";
import { contextPolicy, contextPlan } from "../../lab/context.mjs";
import { contextLearner } from "../../lab/context-learning.mjs";
import { plan } from "../../lab/targets.mjs";
import { profile } from "../../lab/profile.mjs";
const originalModes = ["full", "local", "semantic", "adaptive", "learned", "balanced"];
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
export function experiment(name = "balanced") {
  if (!["balanced", "evidence"].includes(name)) throw Error("Unknown experiment");
  const { history, scenarios } = name === "evidence" ? chains : heldout;
  const modes = name === "evidence" ? [...originalModes, name] : originalModes;
  return { history, scenarios, modes, frozen, manifest };
  async function frozen() {
    const { seed, seen, questions } = await train(true);
    assert.equal(seen.size, 108);
    assert.deepEqual(
      seed,
      JSON.parse(readFileSync(new URL("../../reports/balanced-training.json", import.meta.url), "utf8")),
    );
    if (name === "evidence")
      for (const i of heldout.scenarios.keys()) {
        seen.add(fingerprint(heldout.history(i)));
        questions.add(heldout.scenarios[i][1].trim().toLowerCase());
      }
    for (const i of scenarios.keys()) {
      const hash = fingerprint(history(i)),
        q = scenarios[i][1].trim().toLowerCase();
      assert.ok(!seen.has(hash) && !questions.has(q));
      seen.add(hash);
      questions.add(q);
    }
    return { check: seed.check, mode: "frozen", minimum: 5, tradeoff: settings, seed };
  }
  async function manifest(embed, inspect, control = false) {
    const learner = contextLearner(await frozen(), models);
    const policy = contextPolicy({ targets: models, keepTurns: 1, embed }, targets);
    const rows = [],
      extract = [];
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
        inspect?.(i, mode, chosen ?? messages);
        if (control && mode === "evidence") {
          const base = { i, model, mode, info };
          const bare = await contextPlan({
            policy: { ...policy, grounding: false },
            option: { mode },
            model,
            outbound,
            route,
            targets,
            retrieval,
          });
          // The control removes only the reminder from compressed requests.
          if (info.mode === "evidence") {
            assert.deepEqual(bare.messages, [messages[0], ...chosen.slice(1)]);
            delete bare.info.retrievalMs;
            base.info = bare.info;
          } else assert.equal(bare.info.mode, "full");
          const hash = digest(model, {
            ...outbound,
            messages: info.mode === "evidence" ? bare.messages : messages,
          });
          extract.push({ ...base, hash });
        }
        rows.push({
          i,
          model,
          mode,
          hash: digest(model, { ...outbound, messages: chosen ?? messages }),
          info,
        });
      }
    }
    if (control) {
      assert.equal(name, "evidence");
      const original = new Set(rows.map((r) => r.hash));
      const novel = extract.filter((r) => r.info.mode === "evidence");
      assert.ok(
        novel.every((r) => !original.has(r.hash)),
        "Control would duplicate an existing provider payload",
      );
      return novel;
    }
    return rows;
  }
}
export const { modes, frozen, manifest } = experiment();
