import { readFileSync, writeFileSync } from "node:fs";
import { grade, hash, models, rates, usd, task } from "./workload.mjs";
import { select, fit } from "./policy.mjs";
import { render } from "./viewer.mjs";
export function simulated() {
  return Array.from({ length: 200 }, (_, i) => task(i)).flatMap((t, i) =>
    models.map((model, j) => {
      const u = parseInt(hash([i, j]).slice(0, 8), 16) / 2 ** 32;
      const fail = u < [0.04, 0.13, 0.29, 0.62, 0.42][i % 5] / (1 + j);
      const answer = JSON.stringify(fail ? { action: "lookup", value: "INVALID" } : t.expected);
      return {
        ...t,
        source: "simulation",
        model,
        revision: "mock-v1",
        input: 80,
        output: 20,
        ms: Math.round(200 + u * 350 + j * 160),
        usd: usd(model, 80, 20),
        answer,
      };
    }),
  );
}
const pct = (x, p) => x.slice().sort((a, b) => a - b)[Math.ceil(x.length * p) - 1];
export function replay(input, { floor = 0.8, list = models } = {}) {
  if (
    !input.length ||
    !Number.isFinite(floor) ||
    floor < 0 ||
    floor > 1 ||
    !list.length ||
    new Set(list).size !== list.length ||
    list.some(
      (m, i) => !models.includes(m) || (i > 0 && models.indexOf(m) < models.indexOf(list[i - 1])),
    )
  )
    throw Error("Invalid replay configuration");
  const groups = new Map(),
    splits = new Map();
  const rows = input
    .filter((r) => list.includes(r.model))
    .map((r) => ({ ...r, pass: grade(r, r.answer) }));
  for (const r of rows) {
    if (
      !r.id ||
      !r.kind ||
      !r.family ||
      !r.expected ||
      typeof r.prompt !== "string" ||
      typeof r.answer !== "string" ||
      !["train", "test"].includes(r.split) ||
      ![r.ms, r.usd].every((n) => Number.isFinite(n) && n >= 0) ||
      r.source !== input[0].source
    )
      throw Error("Invalid observation");
    if (splits.has(r.family) && splits.get(r.family) !== r.split) throw Error("Train/test leakage");
    splits.set(r.family, r.split);
    const g = groups.get(r.id) ?? new Map();
    const first = g.values().next().value;
    const identity = (x) => hash([x.prompt, x.expected, x.split, x.family, x.kind]);
    if (g.has(r.model) || (first && identity(first) !== identity(r)))
      throw Error("Duplicate or inconsistent task " + r.id);
    g.set(r.model, r);
    groups.set(r.id, g);
  }
  const complete = [...groups.values()].filter((g) => g.size === list.length);
  const training = complete.filter((g) => g.get(list[0]).split === "train");
  const learned = fit(
    training.flatMap((g) => [...g.values()]),
    list,
    floor,
  );
  const traces = [];
  for (const g of complete) {
    const t = g.get(list[0]);
    if (t.split !== "test") continue;
    const route = select(t.prompt, list);
    if (!route.ok) throw Error("Unexpected abstention " + t.id);
    const chain = route.decision.candidates;
    const adaptive = learned(t.kind, chain);
    const choices = {
      Economy: list[0],
      Premium: list.at(-1),
      Portfolio: chain[0],
      Adaptive: adaptive.model,
    };
    const answers = Object.fromEntries(
      [...g].map(([m, r]) => [m, { answer: r.answer, ms: r.ms, usd: r.usd, pass: r.pass }]),
    );
    traces.push({
      id: t.id,
      kind: t.kind,
      family: t.family,
      prompt: t.prompt,
      expected: t.expected,
      choices,
      answers,
      adaptive,
      tier: route.decision.tier,
    });
  }
  if (!traces.length) throw Error("No fully paired test cases for selected models");
  const stats = Object.keys(traces[0].choices).map((policy) => {
    const results = traces.map((t) => t.answers[t.choices[policy]]);
    const passed = results.filter((r) => r.pass).length;
    const cost = results.reduce((s, r) => s + r.usd, 0);
    const diff = traces.map(
      (t, i) => Number(results[i].pass) - Number(t.answers[t.choices.Premium].pass),
    );
    const batches = [...new Set(traces.map((t) => t.family))].map((f) =>
      diff.filter((_, i) => traces[i].family === f),
    );
    let seed = 921;
    const boot = Array.from({ length: 1000 }, () => {
      const d = batches.flatMap(
        () =>
          batches[
            Math.floor(
              ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 2 ** 32) * batches.length,
            )
          ],
      );
      return d.reduce((a, b) => a + b, 0) / d.length;
    });
    return {
      policy,
      passed,
      total: results.length,
      cost,
      costPerPass: passed ? cost / passed : null,
      p50: pct(
        results.map((r) => r.ms),
        0.5,
      ),
      p95: pct(
        results.map((r) => r.ms),
        0.95,
      ),
      wins: diff.filter((d) => d > 0).length,
      losses: diff.filter((d) => d < 0).length,
      delta95: batches.length >= 5 ? [pct(boot, 0.025), pct(boot, 0.975)] : null,
    };
  });
  return {
    source: input[0].source,
    models: list,
    floor,
    hash: hash(input),
    policyHash: hash([
      list,
      rates,
      floor,
      fit.toString(),
      select.toString(),
      readFileSync(new URL("../dist/index.js", import.meta.url), "utf8"),
    ]),
    observations: rows.length,
    available: groups.size,
    paired: complete.length,
    training: training.length,
    stats,
    traces,
  };
}
export function report(data, path) {
  const lines = [
    "# SmartRoute / " + data.source,
    "",
    data.paired +
      " of " +
      data.available +
      " tasks paired across " +
      data.models.join(", ") +
      ". " +
      data.training +
      " training, " +
      data.traces.length +
      " test. Single attempt, estimated USD.",
    "",
    "| Policy | Correct | Total USD | USD / pass | p50 / p95 ms | Wins / losses vs premium |",
    "|---|---:|---:|---:|---:|---:|",
    ...data.stats.map((s) =>
      [
        s.policy,
        s.passed + "/" + s.total,
        s.cost.toFixed(7),
        s.costPerPass?.toFixed(7) ?? "—",
        s.p50 + " / " + s.p95,
        s.wins + " / " + s.losses,
      ].join(" | "),
    ),
    "",
    "The quality floor is " +
      (data.floor * 100).toFixed(0) +
      "%. W/L counts use paired test tasks. " +
      (data.stats[0].delta95
        ? "See JSON for exploratory batch bootstrap intervals."
        : "Too few independent batches to report a reliable interval."),
    "",
    "## Adaptive regressions versus premium",
    "",
    ...data.traces
      .filter((t) => t.answers[t.choices.Premium].pass && !t.answers[t.choices.Adaptive].pass)
      .map((t) => "- " + t.id + " · " + t.kind),
    "",
    "Input SHA256 " + data.hash,
    "",
    "Policy SHA256 " + data.policyHash,
    "",
  ];
  writeFileSync(path + ".md", lines.join("\n"));
  writeFileSync(path + ".json", JSON.stringify(data, null, 2) + "\n");
  writeFileSync(path + ".html", render(data));
  console.log(lines.slice(0, 10).join("\n"));
}
export function run(args) {
  const [file = "simulation", path = "report", floor = "0.8", subset] = args;
  const input =
    file === "simulation"
      ? simulated()
      : readFileSync(file, "utf8").trim().split(/\r?\n/).map(JSON.parse);
  const options = { floor: Number(floor), list: subset?.split(",") };
  const data = replay(input, options);
  const presets = [0.4, 0.6, 0.8, 0.95]
    .filter((f) => f !== options.floor)
    .map((f) => {
      const other = replay(input, { ...options, floor: f });
      return {
        floor: f,
        stats: other.stats,
        decisions: other.traces.map((t) => ({ model: t.adaptive.model, reason: t.adaptive.reason })),
      };
    });
  report({ ...data, presets }, path);
}
