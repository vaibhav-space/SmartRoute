// Jeffreys prior on the four cells of a paired binary outcome table.
// Collapse both agreement cells into ties: Dirichlet(1/2, 1/2, 1).
export function pairedQuality({ pairs, passed, fullPassed, regressions }) {
  const wins = passed - fullPassed + regressions;
  const ties = pairs - wins - regressions;
  const mass = pairs + 2;
  const mean = (wins - regressions) / mass;
  const variance = ((wins + regressions + 1) / mass - mean * mean) / (mass + 1);
  return { wins, losses: regressions, ties, mean, sd: Math.sqrt(Math.max(0, variance)) };
}

export function preferences(options = {}) {
  if (
    !options ||
    typeof options !== "object" ||
    Array.isArray(options) ||
    Object.keys(options).some((k) => !["valueMicros", "risk", "maxLoss"].includes(k))
  )
    throw Error("Invalid context tradeoff");
  const { valueMicros = 2500, risk = 1, maxLoss = 0.1 } = options;
  if (
    !Number.isSafeInteger(valueMicros) ||
    valueMicros <= 0 ||
    !Number.isFinite(risk) ||
    risk < 0 ||
    risk > 10 ||
    !Number.isFinite(maxLoss) ||
    maxLoss < 0 ||
    maxLoss > 1
  )
    throw Error("Invalid context tradeoff");
  return { valueMicros, risk, maxLoss };
}

// The score is a decision utility, not a confidence level. Compare with the
// zero utility of full history and never trade past the quality guard.
export function balance(rows, savings, minimum, settings) {
  const { valueMicros, risk, maxLoss } = settings;
  const evidence = [];
  let suggested = "full",
    best = 0;
  for (const row of rows) {
    const savedMicros = savings[row.strategy];
    if (!Number.isFinite(savedMicros) || savedMicros < 0) continue;
    const quality = pairedQuality(row);
    const adjusted = quality.mean - risk * quality.sd;
    const utility = adjusted + savedMicros / valueMicros;
    const reason =
      row.pairs < minimum
        ? "few_pairs"
        : !row.passed
          ? "no_pass"
          : adjusted < -maxLoss
            ? "quality_guard"
            : utility <= 0
              ? "low_utility"
              : "eligible";
    evidence.push({
      strategy: row.strategy,
      pairs: row.pairs,
      ...quality,
      savedMicros,
      adjusted,
      utility,
      reason,
    });
    if (reason === "eligible" && utility > best) {
      best = utility;
      suggested = row.strategy;
    }
  }
  return { suggested, settings, evidence };
}
