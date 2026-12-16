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

test("context experiments reconcile every hold and keep failed cases in the denominator", () => {
  const expected = {
    reference: /^juniper-81\.?$/i,
    correction: /^willow\.?$/i,
    constraint: /^ground( shipping)?\.?$/i,
  };
  for (const file of ["context-first", "context-second", "context"]) {
    const { rows, budget, writer, dest } = JSON.parse(readFileSync("reports/" + file + ".json", "utf8"));
    assert.equal(budget.reservedMicros, 0);
    assert.equal(
      budget.spentMicros,
      rows.reduce((sum, r) => sum + r.costMicros, 0),
    );
    for (const id of Object.keys(expected)) {
      const direct = rows.filter((r) => r.id === id && !r.forcedSwitch);
      assert.deepEqual(direct.map((r) => r.mode).sort(), ["auto", "full", "manual"]);
    }
    for (const row of rows) {
      assert.equal(row.passed, row.status === 200 && expected[row.id].test(row.answer));
      if (row.forcedSwitch)
        assert.deepEqual(
          row.attempts.map((a) => a.model),
          [writer, dest],
        );
      if (file === "context" && row.mode === "auto" && row.id === "constraint") {
        assert.equal(row.reason, "explicit_constraint");
        assert.equal(row.applied, "full");
        assert.equal(row.summaryMs, undefined);
      }
    }
  }
});

test("live selection comparison covers every case and reconciles retries and summary usage", async () => {
  const { execFileSync } = await import("node:child_process");
  execFileSync(process.execPath, ["examples/selection-report.mjs"]);
});

test("semantic comparison accounts for all three modes, model assignments and failed calls", async () => {
  const { execFileSync } = await import("node:child_process");
  execFileSync(process.execPath, ["experiments/semantic/report.mjs"]);
});

test("adaptive comparison reconciles all four modes and records each selected strategy", async () => {
  const { execFileSync } = await import("node:child_process");
  execFileSync(process.execPath, ["experiments/semantic/report.mjs", "reports/adaptive.json"]);
  const { rows } = JSON.parse(readFileSync("reports/adaptive.json", "utf8"));
  const selected = rows
    .filter((r) => r.mode === "adaptive" && r.status === 200)
    .map((r) => r.context.mode);
  assert.deepEqual([...new Set(selected)].sort(), ["full", "local", "semantic"]);
});

test("training uses archived verified pairs and rejects duplicate held-out questions", async () => {
  const { verifySplit } = await import("../experiments/semantic/train-context.mjs");
  const { history, scenarios } = await import("../experiments/semantic/unseen.mjs");
  const seed = await verifySplit(scenarios, history);
  assert.equal(
    seed.rows.reduce((s, r) => s + r.pairs, 0),
    67,
  );
  const duplicate = scenarios.map((r) => [...r]);
  duplicate[1][1] = duplicate[0][1].toUpperCase();
  await assert.rejects(verifySplit(duplicate, history), /Repeated test/);
});

test("frozen context decisions and the five-mode held-out report reconcile", async () => {
  const { execFileSync } = await import("node:child_process");
  execFileSync(process.execPath, ["experiments/semantic/report.mjs", "reports/learned.json"]);
});

test("paired quality comparisons count disagreements and control for multiple modes", async () => {
  const { pairedStats } = await import("../experiments/semantic/statistics.mjs");
  const tied = pairedStats(0, 0, 48, 5);
  assert.equal(tied.p, 1);
  assert.equal(tied.delta, 0);
  assert.ok(Math.abs(tied.low + tied.high) < 1e-12);
  assert.ok(Math.abs(tied.high - (1 - Math.pow(0.05 / 20, 1 / 48))) < 1e-12);
  const veto = pairedStats(6, 0, 48, 5);
  assert.equal(veto.p, 2 / 64);
  assert.equal(veto.adjustedP, 10 / 64);
  assert.ok(veto.high > pairedStats(6, 0, 48).high);
  const opposite = pairedStats(0, 6, 48, 5);
  assert.equal(opposite.p, veto.p);
  assert.equal(opposite.low, -veto.high);
  assert.throws(() => pairedStats(40, 10, 48));
});

test("balanced snapshot uses only the three prior suites", async () => {
  const { frozen } = await import("../experiments/semantic/paired.mjs");
  const { seed, mode } = await frozen();
  assert.equal(mode, "frozen");
  assert.equal(
    seed.rows.reduce((n, r) => n + r.pairs, 0),
    108,
  );
});

test("paired Gemini receipts reconcile every plan, answer, decision and budget", async () => {
  const { execFileSync } = await import("node:child_process");
  execFileSync(process.execPath, ["experiments/semantic/paired-report.mjs", "reports/balanced.json"]);
});

test("rollout gate requires evidence on baseline successes and measured savings", async () => {
  const { contextGate } = await import("../lab/server.mjs");
  const rows = Array.from({ length: 59 }, (_, i) => ({
    id: String(i),
    baseline: { passed: true, micros: 10 },
    candidate: { passed: true, micros: 9 },
  }));
  assert.ok(contextGate(rows).pass);
  assert.deepEqual(contextGate(rows.slice(1)).reasons, ["regression_risk"]);
  assert.deepEqual(contextGate(rows, { minSavings: 0.11 }).reasons, ["insufficient_savings"]);
  rows[0].candidate.passed = false;
  const result = contextGate(rows.slice(0, 10));
  assert.ok(Math.abs(result.upperRegression - 0.3941633024365047) < 1e-10);
  assert.equal(result.pass, false);
  rows[1].baseline.passed = false;
  assert.equal(contextGate(rows).baselinePassed, 58);
  assert.equal(contextGate(rows).wins, 1);
  assert.equal(contextGate([rows[1]]).upperRegression, 1);
  assert.equal(contextGate([rows[0]]).upperRegression, 1);
  assert.throws(() => contextGate([rows[0], rows[0]]));
  assert.throws(() => contextGate(rows, { confidence: 1 }));
  assert.throws(() => contextGate([]));
  rows[0].candidate.micros = -1;
  assert.throws(() => contextGate(rows));
});

test("unseen linked tasks have complete gold chains and a separate unanswerable stratum", async () => {
  const { experiment } = await import("../experiments/semantic/paired.mjs");
  const { covers } = await import("../experiments/semantic/chains.mjs");
  const { history, scenarios, frozen } = experiment("evidence");
  await frozen();
  assert.equal(scenarios.length, 40);
  for (const [i, [text, q, answer]] of scenarios.entries()) {
    const messages = history(i);
    const contents = messages.map((m) => m.content);
    assert.equal(contents.at(-1), q);
    for (const fact of text.split("|")) assert.equal(contents.filter((c) => c === fact).length, 1);
    assert.equal(answer === "UNKNOWN", i >= 20 && i < 30);
    if (answer === "UNKNOWN") {
      assert.equal(covers(i, messages), null);
      continue;
    }
    assert.equal(covers(i, messages), true);
    assert.equal(covers(i, []), false);
    const withoutAnswer = messages.filter(
      (m) => !m.content.toLowerCase().includes(answer.toLowerCase()),
    );
    assert.equal(covers(i, withoutAnswer), false);
  }
});

test("linked evidence and prompt control receipts reconcile with both gateway budgets", async () => {
  const { execFileSync } = await import("node:child_process");
  const report = execFileSync(
    process.execPath,
    [
      "experiments/semantic/paired-report.mjs",
      "reports/evidence.json",
      "--control",
      "reports/extract.json",
    ],
    { encoding: "utf8" },
  );
  assert.match(report, /Distinct answers 141 requests 157/);
  const gate = JSON.parse(report.split("Rollout check ").at(-1));
  assert.equal(gate.cases, 40);
  assert.equal(gate.regressions, 1);
  assert.equal(gate.wins, 3);
  assert.deepEqual(gate.reasons, ["regression_risk"]);
});

test("launch benchmark reconciles every recorded model pair, withheld answer and isolated budget", async () => {
  const { execFileSync } = await import("node:child_process");
  const output = execFileSync(process.execPath, ["experiments/launch/report.mjs"], { encoding: "utf8" });
  assert.match(output, /Paired cases 40 both valid on first request 32 total attempts 91/);
  assert.match(output, /matchesPreview: 40/);
  assert.match(output, /verified 32 of 40/);
});
