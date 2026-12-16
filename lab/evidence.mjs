import { terms } from "./select.mjs";

// For closed-book QA only. No retrieved text is interpolated into instructions.
const reminder =
  "Use the conversation as the sole source. Check every link, including the requested person and relationship. A related fact is not proof. If a link is missing, report insufficient information using the requested format.";
export function ground(messages) {
  const [first, ...rest] = messages;
  return first.role === "system"
    ? [{ ...first, content: first.content + "\n" + reminder }, ...rest]
    : [{ role: "system", content: reminder }, ...messages];
}

const labels = (text) =>
  new Set(
    (text.normalize("NFKC").match(/[\p{L}\p{N}]+/gu) ?? [])
      .filter((w) => /^\p{Lu}|\d/u.test(w) && w.length > 1)
      .map((w) => w.toLowerCase()),
  );

// Seed from both vector similarity and exact rare anchors. Expand through
// sparse entity mentions, keeping every branch or declining compression.
export function evidence(turns, question, recent, hit) {
  const docs = turns.map((turn) => turn.map((m) => m.content).join(" "));
  const words = docs.map(terms),
    names = docs.map(labels),
    query = terms(question);
  const postings = new Map();
  for (const [i, set] of words.entries())
    for (const word of set) {
      if (!postings.has(word)) postings.set(word, []);
      postings.get(word).push(i);
    }
  const tail = terms(recent);
  const missing = [...labels(question)].filter((w) => query.has(w) && !postings.has(w) && !tail.has(w));
  if (missing.length) return { reason: "missing_reference", missing: missing.length };
  if (hit.reason) return { reason: hit.reason };
  const anchors = [...query].filter((w) => postings.has(w) && postings.get(w).length <= 3);
  const ranked = hit.scores
    .map((score, i) => ({ i, score, overlap: anchors.filter((w) => words[i].has(w)).length }))
    .sort((a, b) => b.score + 0.12 * b.overlap - (a.score + 0.12 * a.overlap));
  const keep = new Set();
  for (const { i, overlap } of ranked) if (overlap) keep.add(i);
  for (const { i, score } of ranked.slice(0, 4)) if (score >= hit.peak - 0.12) keep.add(i);
  // Never discard the strongest semantic match or break near ties arbitrarily.
  for (const i of hit.seeds) if (hit.scores[i] >= hit.peak - 0.04) keep.add(i);
  if (!anchors.length && (hit.peak < 0.4 || hit.gap < 0.04)) return { reason: "weak_support" };
  const initial = keep.size;
  let depth = 0,
    frontier = [...keep];
  while (frontier.length) {
    if (keep.size > 12 || keep.size > turns.length * 0.65) return { reason: "diffuse_evidence" };
    const next = [];
    for (const i of frontier)
      for (const w of words[i]) {
        const ids = postings.get(w);
        if (ids.length < 2 || ids.length > 3) continue;
        if (!names[i].has(w) && !(ids.length === 2 && w.length >= 5)) continue;
        for (const j of ids)
          if (!keep.has(j)) {
            if (depth === 3) return { reason: "evidence_depth" };
            keep.add(j);
            next.push(j);
          }
      }
    if (next.length) depth++;
    frontier = next;
  }
  return {
    messages: turns.filter((_, i) => keep.has(i)).flat(),
    retainedTurns: keep.size,
    olderTurns: turns.length,
    evidence: {
      depth,
      expanded: keep.size - initial,
      anchors: anchors.length,
      support: anchors.length ? "anchored" : "semantic",
    },
  };
}

// Each group must be witnessed by one historical message. Never satisfy a
// requirement with the system prompt, the current question or generated text.
const normalized = (text) => text.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
export function validRequirements(groups) {
  return (
    Array.isArray(groups) &&
    groups.length > 0 &&
    groups.length <= 8 &&
    groups.every(
      (group) =>
        Array.isArray(group) &&
        group.length > 0 &&
        group.length <= 6 &&
        group.every(
          (phrase) =>
            typeof phrase === "string" &&
            phrase.length <= 96 &&
            /[\p{L}\p{N}]/u.test(normalized(phrase)),
        ),
    )
  );
}
// Escape all metacharacters before adding fixed Unicode word boundaries.
function literal(phrase) {
  const value = normalized(phrase).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp("(?<![\\p{L}\\p{N}\\p{M}_])" + value + "(?![\\p{L}\\p{N}\\p{M}_])", "u");
}
export function missingEvidence(messages, groups) {
  const notes = messages
    .slice(0, -1)
    .filter((m) => m.role === "user" || m.role === "assistant")
    .map((m) => normalized(m.content));
  return groups.flatMap((group, i) => {
    const phrases = group.map(literal);
    return notes.some((note) => phrases.every((phrase) => phrase.test(note))) ? [] : [i];
  });
}
