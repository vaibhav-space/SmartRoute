// Capability is deployment-specific. Price alone says nothing about quality.
export function adaptivePolicy(config, targets) {
  if (config === undefined) return;
  const { order, mode = "shadow", retryRate, maxRetryInputTokens } = config ?? {};
  if (
    !Array.isArray(order) ||
    order.length < 2 ||
    order.length !== targets.length ||
    new Set(order).size !== order.length ||
    order.some((id) => !targets.some((t) => t.id === id)) ||
    !["shadow", "active"].includes(mode) ||
    (retryRate !== undefined && (!Number.isFinite(retryRate) || retryRate < 0 || retryRate > 1)) ||
    (maxRetryInputTokens !== undefined &&
      (!Number.isSafeInteger(maxRetryInputTokens) || maxRetryInputTokens < 0))
  )
    throw Error("Invalid adaptive routing policy");
  const rank = new Map(order.map((model, i) => [model, i]));
  const last = order.length - 1;
  return function decide(route) {
    if (!["portfolio", "outcomes"].includes(route.strategy) || route.candidates.length < 2) return;
    const { difficulty } = route.profile;
    const floor = difficulty === "SIMPLE" ? 0 : difficulty === "MEDIUM" ? Math.floor(last / 2) : last;
    const eligible = [...route.candidates].sort((a, b) => rank.get(a) - rank.get(b));
    const strong = eligible.at(-1);
    const base = eligible.find((id) => rank.get(id) >= floor) ?? strong;
    const first =
      route.strategy === "outcomes" && rank.get(route.candidates[0]) >= rank.get(base)
        ? route.candidates[0]
        : base;
    const input = route.estimatedInputTokens;
    const direct = route.estimates[strong];
    const initial = route.estimates[first];
    // Never infer retry rates from explicit ratings of delivered answers. Those
    // miss rejected first attempts. Without a prior, report break-even only.
    const retry = first !== strong;
    const cascade = retry && retryRate !== undefined ? initial + retryRate * direct : undefined;
    let reason =
      first !== base ? "outcomes" : rank.get(strong) < floor ? "best_available" : "difficulty";
    let selected = first;
    if (retry && input > maxRetryInputTokens) {
      selected = strong;
      reason = "retry_input_limit";
    } else if (retry && cascade !== undefined && cascade >= direct) {
      selected = strong;
      reason = "retry_cost";
    }
    const candidates = selected === strong ? [strong] : [selected, strong];
    route.adaptive = {
      mode,
      reason,
      baseline: route.candidates[0],
      suggested: candidates,
      first,
      strong,
      initialUsd: initial,
      directUsd: direct,
      retryRate,
      cascadeUsd: cascade,
      breakEvenRetryRate: retry && direct > 0 ? Math.max(0, 1 - initial / direct) : undefined,
      estimatedInputTokens: input,
      estimatedRetryInputTokens: candidates.length > 1 ? input : 0,
    };
    if (mode === "active") {
      route.candidates = candidates;
      route.strategy = "adaptive";
    }
  };
}
