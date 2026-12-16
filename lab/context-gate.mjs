// One-sided exact binomial upper limit. Sum relative log probabilities to
// avoid underflow for large holdouts. No normal approximation at zero events.
function upper(k, n, alpha) {
  if (k === n) return 1;
  if (!k) return -Math.expm1(Math.log(alpha) / n);
  let low = k / n,
    high = 1;
  for (let step = 0; step < 55; step++) {
    const p = (low + high) / 2;
    if (p === high || p === low) break;
    const odds = Math.log(p) - Math.log1p(-p);
    let logTerm = n * Math.log1p(-p),
      logSum = logTerm;
    for (let j = 1; j <= k; j++) {
      logTerm += Math.log((n - j + 1) / j) + odds;
      logSum = Math.max(logSum, logTerm) + Math.log1p(Math.exp(-Math.abs(logSum - logTerm)));
    }
    if (logSum > Math.log(alpha)) low = p;
    else high = p;
  }
  return high;
}

// Fixed holdout, one preselected comparison. A win elsewhere cannot offset
// a regression on a previously working request.
export function contextGate(rows, { maxRegression = 0.05, minSavings = 0.1, confidence = 0.95 } = {}) {
  const fraction = (x) => Number.isFinite(x) && x >= 0 && x < 1;
  if (
    !Array.isArray(rows) ||
    !rows.length ||
    !fraction(maxRegression) ||
    !fraction(minSavings) ||
    !fraction(confidence) ||
    confidence < 0.5
  )
    throw Error("Invalid holdout or gate thresholds");
  const ids = new Set();
  let baselinePassed = 0,
    regressions = 0,
    wins = 0,
    baselineMicros = 0,
    candidateMicros = 0;
  for (const { id, baseline, candidate } of rows) {
    if (
      typeof id !== "string" ||
      !id.trim() ||
      ids.has(id.trim()) ||
      [baseline, candidate].some(
        (r) => typeof r?.passed !== "boolean" || !Number.isSafeInteger(r.micros) || r.micros < 0,
      )
    )
      throw Error("Expected unique IDs and paired verified outcomes with costs");
    ids.add(id.trim());
    baselinePassed += +baseline.passed;
    regressions += +(baseline.passed && !candidate.passed);
    wins += +(!baseline.passed && candidate.passed);
    baselineMicros += baseline.micros;
    candidateMicros += candidate.micros;
  }
  if (!Number.isSafeInteger(baselineMicros) || !Number.isSafeInteger(candidateMicros))
    throw Error("Cost overflow");
  const upperRegression = upper(regressions, baselinePassed, 1 - confidence);
  const savings = baselineMicros ? (baselineMicros - candidateMicros) / baselineMicros : null;
  const reasons = [];
  if (upperRegression > maxRegression) reasons.push("regression_risk");
  if (savings === null || savings < minSavings) reasons.push("insufficient_savings");
  return {
    pass: !reasons.length,
    reasons,
    cases: rows.length,
    baselinePassed,
    regressions,
    wins,
    upperRegression,
    confidence,
    maxRegression,
    baselineMicros,
    candidateMicros,
    savings,
    minSavings,
  };
}
