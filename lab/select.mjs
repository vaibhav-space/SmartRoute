// Extract complete turns. Never synthesize text, reorder roles or split a reply.
const stop = new Set(
  "a an and are as at be by can could did do does for from give have how i in is it me my of on or our please tell that the their this to us was we what when where which who will with would you your current currently latest confirmed new final".split(
    " ",
  ),
);
export function terms(text) {
  return new Set(
    (
      text
        .normalize("NFKC")
        .toLowerCase()
        .match(/[\p{L}\p{N}]+/gu) ?? []
    ).filter((w) => !stop.has(w) && w.length > 1),
  );
}
export function eligibleTurns(older, question) {
  if (older.length < 2 || older[0].role !== "user") return;
  // A partial transcript cannot reliably answer global questions.
  if (
    /\b(?:all|every|everything|entire|summari[sz]e|recap|total|count|how many|timeline|throughout|overview)\b/i.test(
      question,
    )
  )
    return;
  const turns = [];
  for (const m of older) {
    if (m.role === "user") turns.push([]);
    turns.at(-1).push(m);
  }
  if (turns.length < 4) return;
  return turns;
}
export function selectTurns(older, question, seeds = new Set()) {
  const turns = eligibleTurns(older, question);
  if (!turns) return;
  const termsByTurn = turns.map((t) => terms(t.map((m) => m.content).join(" ")));
  const query = terms(question);
  const counts = new Map();
  for (const words of termsByTurn)
    for (const word of words) counts.set(word, (counts.get(word) ?? 0) + 1);
  // Use discriminating terms only. Keep every matching revision, including ties.
  const anchors = [...query].filter(
    (w) => counts.has(w) && counts.get(w) <= turns.length / 3 && (w.length >= 4 || /\d/.test(w)),
  );
  if (!anchors.length && !seeds.size) return;
  // One bounded hop follows rare links such as project -> provider -> owner.
  // Never recursively expand through generic words shared by the whole chat.
  const linked = new Set();
  for (const [i, words] of termsByTurn.entries()) {
    if (!seeds.has(i) && !anchors.some((w) => words.has(w))) continue;
    for (const word of words) {
      if (word.length >= 4 && counts.get(word) === 2 && !query.has(word)) linked.add(word);
    }
  }
  const keep = new Set();
  for (const [i, words] of termsByTurn.entries()) {
    const match = anchors.some((w) => words.has(w)) || [...words].some((w) => linked.has(w));
    const update = turns[i].some((m) =>
      /\b(?:instead|changed|correction|revised|update|replace[sd]?|actually|cancelled|ignore|moved|no longer|not|avoid|always|never|must|only|unless|except|required|forbidden)\b/i.test(
        m.content,
      ),
    );
    if (seeds.has(i) || match || update) {
      keep.add(i);
      if (i > 0) keep.add(i - 1);
      if (i + 1 < turns.length) keep.add(i + 1);
    }
  }
  return {
    messages: turns.filter((_, i) => keep.has(i)).flat(),
    retainedTurns: keep.size,
    olderTurns: turns.length,
  };
}
