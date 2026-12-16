// Similarity-weighted comparisons inspired by RouteLLM's SW ranking router.
// We compare application verdicts for one pair, without fitting Arena Elo.
export function unit(vector, dimension) {
  const v = Float64Array.from(vector);
  if (!v.length || v.length > 4096 || (dimension && dimension !== v.length))
    throw Error("Embedding dimension mismatch");
  const norm = Math.hypot(...v);
  if (!Number.isFinite(norm) || !norm) throw Error("Invalid embedding");
  return v.map((x) => x / norm);
}
export async function trainPairRouter({
  weak,
  strong,
  rows,
  embed,
  minimum = 3,
  neighbors = 8,
  similarity = 0.75,
  threshold = 0.5,
}) {
  if (
    !weak ||
    !strong ||
    weak === strong ||
    !Array.isArray(rows) ||
    typeof embed !== "function" ||
    !Number.isInteger(minimum) ||
    minimum < 2 ||
    !Number.isInteger(neighbors) ||
    neighbors < minimum ||
    neighbors > 128 ||
    ![similarity, threshold].every((v) => Number.isFinite(v) && v > 0 && v <= 1)
  )
    throw Error("Invalid pair configuration");
  const paired = new Map();
  for (const r of rows) {
    if (r.split !== "train" || ![weak, strong].includes(r.model)) continue;
    if (typeof r.prompt !== "string" || !r.prompt.trim() || typeof r.passed !== "boolean")
      throw Error("Invalid training row");
    const pair = paired.get(r.prompt) ?? new Map();
    if (pair.has(r.model)) throw Error("Duplicate training verdict");
    pair.set(r.model, r.passed);
    paired.set(r.prompt, pair);
  }
  const samples = [];
  for (const [text, pair] of paired) {
    if (pair.size !== 2) continue;
    const vector = unit(await embed(text), samples[0]?.vector.length);
    samples.push({ vector, weak: pair.get(weak), strong: pair.get(strong) });
  }
  if (samples.length < minimum) throw Error("Insufficient matched training prompts");
  return Object.freeze({
    weak,
    strong,
    samples: samples.length,
    async predict(text, signal) {
      const v = unit(await embed(text, signal), samples[0].vector.length);
      const near = [];
      for (const sample of samples) {
        let dot = 0;
        for (let i = 0; i < v.length; i++) dot += v[i] * sample.vector[i];
        if (dot >= similarity) near.push({ sample, score: Math.min(1, dot) });
      }
      near.sort((a, b) => b.score - a.score);
      near.length = Math.min(near.length, neighbors);
      if (near.length < minimum) return { matched: near.length, decision: "abstain" };
      let total = 0,
        recoveries = 0,
        regressions = 0,
        failed = 0;
      for (const { sample, score } of near) {
        const weight = 10 ** (score / near[0].score);
        total += weight;
        if (!sample.weak) failed += weight;
        if (!sample.weak && sample.strong) recoveries += weight;
        if (sample.weak && !sample.strong) regressions += weight;
      }
      const lift = (recoveries - regressions) / total;
      return {
        matched: near.length,
        lift,
        weakFailureRate: failed / total,
        decision: lift >= threshold ? "promote" : "keep",
      };
    },
  });
}
