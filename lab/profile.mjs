// Only stable, bounded labels leave this function. History affects fit and cost
// in plan(), while the latest request supplies evidence about user intent.
export function profile(route, body, check) {
  const last = body.messages.findLast((m) => m.role === "user")?.content ?? "";
  const text = last.toLowerCase().replace(/\s+/g, " ");
  const money = /\b(refunds?|money back|payback|store credit|reimburse\w*)\b/.test(text);
  const returns = /\b(returns?|returning|send (?:\w+ ){0,3}back|take (?:\w+ ){0,3}back)\b/.test(text);
  const window = /\b(window|deadline|by when|how (?:long|many days)|when|last day|time limit)\b/.test(
    text,
  );
  const calculation =
    /\b(calculate|compute|prorat\w*|how much|amount|total|sum|discount\w*|split|partial\w*|percent|deduct\w*)\b|\d%/.test(
      text,
    );
  const complex =
    /\b(unless|except\w*|eligible|eligibility|final sale|after|already|but|exchange|conditions?)\b|\d/.test(
      text,
    );
  let topic = route.taskType,
    difficulty = route.tier;
  if (!body.tools && ["chat", "reasoning_math", "reasoning", "long_context"].includes(route.taskType)) {
    if ((money || returns) && calculation) {
      topic = "refund_calculation";
      difficulty = "REASONING";
    } else if (
      (returns || money) &&
      window &&
      !complex &&
      text.length <= 120 &&
      !["COMPLEX", "REASONING"].includes(route.tier)
    ) {
      topic = returns ? "return_window" : "refund_window";
      difficulty = "SIMPLE";
    } else if (money || returns) {
      topic = "return_policy";
      if (complex && difficulty === "SIMPLE") difficulty = "MEDIUM";
    } else if (calculation && route.taskType === "reasoning_math") topic = "calculation";
    else if (/\b(shipping|delivery|postage|parcel|tracking)\b/.test(text)) topic = "shipping";
  }
  const context = route.estimatedInputTokens >= 4096 ? "long" : "short";
  return {
    topic,
    difficulty,
    context,
    scope: [
      topic,
      difficulty,
      context,
      check ?? "",
      body.tools ? "tool" : body.response_format ? "json" : "text",
    ].join(":"),
  };
}
