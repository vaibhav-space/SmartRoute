import test from "node:test";
import assert from "node:assert/strict";
import { gradeSQL, audit, pair } from "../lab/sql/audit.mjs";
import { live } from "../lab/sql/live.mjs";
test("SQLite allows the intended table only", () => {
  const answers = [
    "SELECT COUNT(DISTINCT rev) FROM edits",
    "DROP TABLE edits",
    "SELECT 1; SELECT 2",
    "PRAGMA table_info(edits)",
    "SELECT * FROM sqlite_master",
    "SELECT random()",
  ].map((sql) => ({ id: 1, sql }));
  const check = gradeSQL(answers);
  assert.deepEqual(
    check.full.map((x) => x.passCheck),
    [true, false, false, false, false, false],
  );
});
test("sample-only gate cannot see later rows", () => {
  const result = gradeSQL([{ id: 1, sql: "SELECT 8" }], true);
  assert.equal(result.sample[0].passCheck, true);
  assert.ok(!("full" in result));
});
test("a false accept remains visible in the final score", async () => {
  const r = await live(1, async () => ({ answer: "SELECT 8", input: 50, output: 3 }));
  assert.equal(r.steps.length, 1);
  assert.equal(r.full.passCheck, false);
});
test("verified execution recovers from a bad query, counting both costs", async () => {
  const r = await live(1, async (model) => ({
    answer: model === pair[0] ? "SELECT 0" : "SELECT COUNT(DISTINCT rev) FROM edits",
    input: 50,
    output: 10,
  }));
  assert.equal(r.model, pair[1]);
  assert.equal(r.steps.length, 2);
  assert.equal(r.spentMicros, 68);
  assert.equal(r.full.passCheck, true);
});
test("unpaired or mismatched observations are never scored as wins", async () => {
  await assert.rejects(audit([]), /No paired/);
  await assert.rejects(audit([{ id: 1, model: pair[0], promptHash: "stale" }]), /mismatch/);
});
test("provider request construction is bounded and never includes repository records", async (t) => {
  const { generate } = await import("../lab/sql/provider.mjs");
  const prior = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = "test";
  t.after(() => {
    if (prior === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = prior;
  });
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const request = JSON.parse(init.body);
    assert.equal(request.generationConfig.maxOutputTokens, 384);
    assert.ok(!request.contents[0].parts[0].text.includes("src/index.ts"));
    return Response.json({
      candidates: [{ content: { parts: [{ text: "SELECT 1" }] }, finishReason: "STOP" }],
      usageMetadata: { promptTokenCount: 42, totalTokenCount: 44 },
    });
  });
  assert.equal((await generate(pair[0], 1)).output, 2);
});
test("the recorded benchmark retains the recovery, abstention and false acceptance", async () => {
  const { parse, fixture } = await import("../lab/sql/audit.mjs");
  const report = await audit(parse(fixture));
  assert.equal(report.cases.length, 18);
  assert.equal(report.cases[11].choice, 1);
  assert.equal(report.cases[12].choice, null);
  assert.equal(report.cases[13].choice, 0);
  assert.equal(report.cases[13].attempts[0].full.passCheck, false);
  assert.deepEqual(
    report.policies.map((p) => p.correct),
    [15, 15, 16],
  );
  for (const t of report.cases) {
    assert.ok(t.attempts.every((a) => Number.isInteger(a.output)));
    assert.equal(
      t.costMicros,
      t.steps.reduce((s, a) => s + a.costMicros, 0),
    );
  }
});
