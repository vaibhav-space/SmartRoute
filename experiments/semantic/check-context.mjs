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

test("adaptive replay exercises all strategies and retains distant exceptions", async () => {
  const { history: hardHistory } = await import("./hard.mjs");
  const embed = await localEncoder();
  let batches = 0;
  const policy = contextPolicy(
    {
      targets: ["answer"],
      keepTurns: 1,
      embed: (...args) => {
        batches++;
        return embed(...args);
      },
    },
    [{ id: "answer" }],
  );
  for (const [i, expected] of [
    [0, "local"],
    [28, "full"],
    [12, "semantic"],
  ]) {
    const messages = hardHistory(i);
    const plan = await contextPlan({
      policy,
      model: "answer",
      option: { mode: "adaptive" },
      outbound: { messages },
      route: {},
      retrieval: { signal: new AbortController().signal, timeout: 1000 },
    });
    assert.equal(plan.info.mode, expected);
    assert.equal(plan.info.requested, "adaptive");
    if (i === 28) {
      assert.equal(plan.info.reason, "history_risk");
      assert.equal(plan.messages, undefined);
    }
    if (i === 12) assert.ok(plan.messages.some((m) => m.content.includes("ferry")));
  }
  assert.equal(batches, 1);
});

test("evidence and its prompt control retain all labeled facts on answerable linked cases", async () => {
  const { experiment } = await import("./paired.mjs");
  const { covers } = await import("./chains.mjs");
  const { manifest } = experiment("evidence");
  const encoder = await localEncoder();
  const dropped = [];
  const rows = await manifest(encoder, (i, mode, messages) => {
    if (mode === "evidence" && covers(i, messages) === false) dropped.push(i);
  });
  assert.deepEqual(dropped, []);
  const shortened = rows.filter((r) => r.mode === "evidence" && r.info.mode === "evidence");
  assert.ok(shortened.length > 0);
  assert.ok(shortened.some((r) => r.info.evidence.depth === 3));
  const control = await manifest(encoder, undefined, true);
  assert.equal(control.length, shortened.length);
});
