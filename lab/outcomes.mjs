// Feedback is attributed from a completed receipt, never caller-supplied model names.
export function memoryOutcomes() {
  const stats = new Map();
  return {
    outcomes: () => [...stats.values()],
    feedback(receipt, passed) {
      if (receipt.rated !== undefined) return { accepted: false };
      const { model, taskType } = receipt;
      const scope = receipt.profile.scope;
      const key = JSON.stringify([model, taskType, scope]);
      const row = stats.get(key) ?? { model, taskType, scope, samples: 0, passed: 0 };
      row.samples++;
      row.passed += Number(passed);
      stats.set(key, row);
      receipt.rated = passed;
      return { accepted: true };
    },
  };
}
export async function learn(route, account, alias) {
  if (
    !account?.learning ||
    route.candidates.length < 2 ||
    route.strategy !== "portfolio" ||
    !["auto", "local"].includes(alias ?? "auto")
  )
    return;
  const evidence = await account.outcomes(route.profile.scope);
  const scores = route.candidates.map((model) => {
    const row = evidence.find(
      (r) => r.scope === route.profile.scope && r.taskType === route.taskType && r.model === model,
    );
    const { samples = 0, passed = 0 } = row ?? {};
    return { model, samples, passed, estimate: (passed + 1) / (samples + 2) };
  });
  // No automatic exploration: keep baseline until it and a challenger have evidence.
  const minimum = account.minimum;
  const current = scores[0];
  const qualified = scores.filter((s) => s.samples >= minimum && s.estimate >= current.estimate + 0.1);
  qualified.sort(
    (a, b) => b.estimate - a.estimate || route.estimates[a.model] - route.estimates[b.model],
  );
  const winner = current.samples >= minimum ? qualified[0] : undefined;
  route.learning = {
    scope: route.profile.scope,
    mode: account.learning,
    minimum,
    scores,
    baseline: current.model,
    suggested: winner?.model ?? current.model,
  };
  if (winner && account.learning === "active") {
    route.candidates.splice(route.candidates.indexOf(winner.model), 1);
    route.candidates.unshift(winner.model);
    route.strategy = "outcomes";
  }
}
export async function feedback(account, body) {
  if (!account?.learning) return [404, { error: "learning_disabled" }];
  if (
    typeof body?.passed !== "boolean" ||
    typeof body.traceId !== "string" ||
    Object.keys(body).some((k) => !["passed", "traceId"].includes(k))
  )
    return [400, { error: "expected_traceId_and_passed" }];
  const receipt = account.receipt(body.traceId);
  if (!receipt) return [404, { error: "receipt_not_found" }];
  if (
    receipt.status !== 200 ||
    !receipt.taskType ||
    !receipt.model ||
    receipt.attempts.at(-1)?.outcome !== "success"
  )
    return [422, { error: "not_a_completed_inference" }];
  if (receipt.rated !== undefined) return [409, { error: "already_rated" }];
  const result = await account.feedback(receipt, body.passed);
  return result.accepted ? [200, result] : [409, { error: "already_rated" }];
}
