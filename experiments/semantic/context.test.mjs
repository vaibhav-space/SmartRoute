// Optional integration check. Run with OFFLINE=1 after caching the pinned model.
import test from "node:test";
import assert from "node:assert/strict";
import { localEncoder } from "./context.mjs";
import { contextPlan, contextPolicy } from "../../lab/context.mjs";
import { history } from "./conversations.mjs";

test("MiniLM keeps the outage evidence despite a paraphrase", async () => {
  const embed = await localEncoder();
  const policy = contextPolicy({ targets: ["answer"], keepTurns: 1, embed }, [{ id: "answer" }]);
  const messages = history(3);
  const plan = (mode) =>
    contextPlan({
      policy,
      model: "answer",
      option: { mode },
      outbound: { messages },
      route: {},
      retrieval: { signal: new AbortController().signal, timeout: 1000 },
    });
  const semantic = await plan("semantic");
  assert.equal(semantic.info.mode, "semantic");
  assert.equal(semantic.messages[0], messages[0]);
  assert.equal(semantic.messages.at(-1), messages.at(-1));
  assert.ok(semantic.messages.some((m) => m.content.includes("power outage")));
  assert.ok(semantic.info.after < semantic.info.before);
  const originalIndexes = semantic.messages.map((m) => messages.indexOf(m));
  assert.ok(originalIndexes.every((idx, i) => idx >= 0 && (!i || idx > originalIndexes[i - 1])));
});
