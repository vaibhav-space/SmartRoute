import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { task, grade, instruction } from "../lab/workload.mjs";
test("published live receipts reconcile and match the fixed application checks", () => {
  const data = JSON.parse(readFileSync("reports/live.json", "utf8"));
  assert.equal(data.instruction, instruction);
  const { runs, budget } = data;
  assert.deepEqual(
    runs.map((r) => r.id),
    ["SR-020", "SR-001", "SR-009"],
  );
  for (const { id, question, expected, answer, receipt } of runs) {
    const item = task(Number(id.slice(3)) - 1);
    assert.equal(question, item.prompt);
    assert.deepEqual(expected, item.expected);
    assert.equal(receipt.check, id);
    assert.equal(receipt.status, answer ? 200 : 503);
    assert.equal(grade(item, JSON.stringify(answer)), !!answer);
    assert.equal(receipt.attempts.at(-1).outcome === "success", !!answer);
    assert.equal(
      receipt.attempts.reduce((sum, r) => sum + r.costMicros, 0),
      receipt.spentMicros,
    );
  }
  assert.equal(budget.attempts, runs.flatMap((r) => r.receipt.attempts).length);
  assert.equal(
    budget.spentMicros,
    runs.reduce((s, r) => s + r.receipt.spentMicros, 0),
  );
  assert.equal(budget.reservedMicros, 0);
  assert.equal(budget.spentMicros + budget.remainingMicros, budget.limitMicros);
});
