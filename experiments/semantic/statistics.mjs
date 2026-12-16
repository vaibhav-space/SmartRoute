// Exact finite-sample calculations for a small paired benchmark (up to 100 trials).
import assert from "node:assert/strict";

function cdf(k, n, p) {
  if (k < 0) return 0;
  if (k >= n) return 1;
  if (p === 1) return 0;
  let term = (1 - p) ** n,
    total = term;
  for (let i = 1; i <= k; i++) {
    term *= ((n - i + 1) / i) * (p / (1 - p));
    total += term;
  }
  return total;
}

// One-sided Clopper-Pearson upper limit. Use symmetry for the lower limit.
function upper(k, n, tail) {
  if (k === n) return 1;
  let lo = 0,
    hi = 1;
  for (let i = 0; i < 60; i++) {
    const p = (lo + hi) / 2;
    if (cdf(k, n, p) > tail) lo = p;
    else hi = p;
  }
  return hi;
}

export function pairedStats(wins, losses, n, comparisons = 1) {
  assert.ok(
    [wins, losses, n, comparisons].every(Number.isSafeInteger) &&
      n > 0 &&
      n <= 100 &&
      wins >= 0 &&
      losses >= 0 &&
      wins + losses <= n &&
      comparisons >= 1,
  );
  const discordant = wins + losses;
  const p = Math.min(1, 2 * cdf(Math.min(wins, losses), discordant, 0.5));
  // Four one-sided limits per comparison: no independence between arms assumed.
  const tail = 0.05 / (4 * comparisons);
  const lower = (k) => 1 - upper(n - k, n, tail);
  return {
    wins,
    losses,
    ties: n - discordant,
    delta: (wins - losses) / n,
    low: lower(wins) - upper(losses, n, tail),
    high: upper(wins, n, tail) - lower(losses),
    p,
    adjustedP: Math.min(1, p * comparisons),
  };
}
