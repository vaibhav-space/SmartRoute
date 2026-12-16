// Capability is deployment-specific. Price alone says nothing about quality.
export function adaptivePolicy(config, targets) {
  if (config === undefined) return;
  const {
    pair,
    order,
    mode = "shadow",
    retryRate,
    maxRetryInputTokens,
    verifiedFallback = false,
  } = config ?? {};
  if (
    typeof verifiedFallback !== "boolean" ||
    !Array.isArray(order) ||
    (pair !== undefined &&
      (!pair ||
        typeof pair.predict !== "function" ||
        !order?.includes(pair.weak) ||
        !order?.includes(pair.strong) ||
        order.indexOf(pair.strong) <= order.indexOf(pair.weak))) ||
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
  return async function decide(route, body, signal) {
    if (!["portfolio", "outcomes"].includes(route.strategy) || route.candidates.length < 2) return;
    const { difficulty } = route.profile;
    const floor = difficulty === "SIMPLE" ? 0 : difficulty === "MEDIUM" ? Math.floor(last / 2) : last;
    const eligible = [...route.candidates].sort((a, b) => rank.get(a) - rank.get(b));
    const strong = eligible.at(-1);
    const base = eligible.find((id) => rank.get(id) >= floor) ?? strong;
    // Compare evidence against this policy's starting model, which can
    // differ from the portfolio's original first candidate.
    let first = base;
    const learning = route.learning;
    if (learning?.mode === "active") {
      const current = learning.scores.find((s) => s.model === base);
      if (current?.samples >= learning.minimum) {
        const winners = learning.scores.filter(
          (s) =>
            rank.get(s.model) > rank.get(base) &&
            s.samples >= learning.minimum &&
            s.estimate >= current.estimate + 0.1,
        );
        winners.sort(
          (a, b) => b.estimate - a.estimate || route.estimates[a.model] - route.estimates[b.model],
        );
        first = winners[0]?.model ?? base;
      }
    }
    const input = route.estimatedInputTokens;
    const direct = route.estimates[strong];
    const initial = route.estimates[first];
    // Never infer retry rates from explicit ratings of delivered answers. Those
    // miss rejected first attempts. Without a prior, report break-even only.
    const retry = first !== strong;
    let prediction;
    const lastMessage = body.messages.at(-1);
    if (
      pair &&
      first === pair.weak &&
      strong === pair.strong &&
      lastMessage.role === "user" &&
      typeof lastMessage.content === "string" &&
      !body.tools &&
      input <= (maxRetryInputTokens ?? Infinity)
    ) {
      const timeout = AbortSignal.any([signal, AbortSignal.timeout(800)]);
      let stop;
      try {
        timeout.throwIfAborted();
        const expired = new Promise((_, reject) => {
          stop = () => reject(timeout.reason);
          timeout.addEventListener("abort", stop, { once: true });
        });
        prediction = await Promise.race([pair.predict(lastMessage.content, timeout), expired]);
      } catch {
        prediction = { decision: "unavailable" };
      } finally {
        if (stop) timeout.removeEventListener("abort", stop);
      }
    }
    // Failure of a check only triggers a retry when a validator is installed.
    const rate =
      route.check && prediction?.weakFailureRate !== undefined ? prediction.weakFailureRate : retryRate;
    const cascade = retry && rate !== undefined ? initial + rate * direct : undefined;
    let reason =
      first !== base ? "outcomes" : rank.get(strong) < floor ? "best_available" : "difficulty";
    let selected = first;
    if (retry && input > maxRetryInputTokens) {
      selected = strong;
      reason = "retry_input_limit";
    } else if (prediction?.decision === "promote") {
      selected = strong;
      reason = "paired_evidence";
    } else if (retry && cascade !== undefined && cascade >= direct) {
      selected = strong;
      reason = "retry_cost";
    }
    const candidates = selected === strong ? [strong] : [selected, strong];
    // A lower-ranked backup is only eligible behind an application verifier.
    // Never override the explicit retry input ceiling or change a pinned request.
    if (
      verifiedFallback &&
      route.check &&
      selected === strong &&
      input <= (maxRetryInputTokens ?? Infinity)
    )
      candidates.push(eligible.at(-2));
    route.adaptive = {
      mode,
      reason,
      baseline: route.candidates[0],
      suggested: candidates,
      first,
      strong,
      initialUsd: initial,
      directUsd: direct,
      prediction,
      retryRate: rate,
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
