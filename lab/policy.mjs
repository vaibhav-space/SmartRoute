import { DEFAULT_ROUTING_CONFIG, tryRoute } from "../dist/index.js";
import { models, rates } from "./workload.mjs";

export function select(prompt, list = models, opts = {}) {
  const tiers = Object.fromEntries(
    Object.keys(DEFAULT_ROUTING_CONFIG.tiers).map((t) => [
      t,
      { primary: list[0], fallback: list.slice(1) },
    ]),
  );
  const config = { ...DEFAULT_ROUTING_CONFIG, tiers, agenticTiers: null, promotions: [] };
  const modelPricing = new Map(
    list.map((m) => [m, { inputPrice: rates[m][0], outputPrice: rates[m][1] }]),
  );
  const modelCapabilities = Object.fromEntries(
    list.map((m) => [
      m,
      { contextWindow: 32768, maxOutputTokens: 2048, supportsTools: false, supportsVision: false },
    ]),
  );
  return tryRoute(prompt, undefined, 128, {
    config,
    modelPricing,
    allowedModels: list,
    modelCapabilities,
    ...opts,
  });
}

// Laplace smoothing. Only training answers influence the fitted policy.
export function fit(rows, list, floor = 0.8) {
  const stats = new Map();
  for (const row of rows) {
    if (row.split !== "train") continue;
    const key = row.kind + "/" + row.model;
    const s = stats.get(key) ?? { n: 0, pass: 0, cost: 0 };
    s.n++;
    s.pass += Number(row.pass);
    s.cost += row.usd;
    stats.set(key, s);
  }
  return (kind, chain) => {
    const scores = list
      .filter((m) => chain.includes(m))
      .map((model) => {
        const s = stats.get(kind + "/" + model);
        if (!s || s.n < 2) return null;
        const quality = (s.pass + 1) / (s.n + 2);
        return { model, quality, cost: s.cost / s.n / quality };
      })
      .filter(Boolean);
    const winners = scores.filter((s) => s.quality >= floor).sort((a, b) => a.cost - b.cost);
    const best = winners[0] ?? scores.sort((a, b) => b.quality - a.quality || a.cost - b.cost)[0];
    return {
      model: best?.model ?? chain[0],
      reason: winners.length
        ? "Lowest expected cost above quality floor"
        : best
          ? "Below floor, highest training pass estimate"
          : "Sparse data, portfolio fallback",
      scores,
    };
  };
}
