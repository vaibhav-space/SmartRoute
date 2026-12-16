import { unit } from "./pairs.mjs";

// Give long turns multiple chances to match, even with short encoder windows.
function chunks(text) {
  const pieces = [];
  for (let start = 0; start < text.length; start += 384) {
    pieces.push(text.slice(start, start + 512));
    if (start + 512 >= text.length) break;
  }
  return pieces;
}

export async function retrieve(turns, question, policy, parent, timeout) {
  const texts = [question],
    owners = [];
  if (question.length > 512 || turns.length > 64) return { reason: "semantic_limit" };
  for (const [i, turn] of turns.entries()) {
    for (const piece of chunks(turn.map((m) => m.content).join("\n"))) {
      texts.push(piece);
      owners.push(i);
    }
  }
  if (texts.length > 97) return { reason: "semantic_limit" };
  const signal = AbortSignal.any([parent, AbortSignal.timeout(timeout)]);
  let abort;
  const start = performance.now();
  try {
    signal.throwIfAborted();
    const cancelled = new Promise((_, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener("abort", abort, { once: true });
    });
    const vectors = await Promise.race([policy.embed(texts, signal), cancelled]);
    signal.throwIfAborted();
    if (!Array.isArray(vectors) || vectors.length !== owners.length + 1) throw Error("Invalid batch");
    const query = unit(vectors[0]);
    const scores = turns.map(() => -1);
    for (const [j, i] of owners.entries()) {
      const v = unit(vectors[j + 1], query.length);
      const score = v.reduce((n, x, k) => n + x * query[k], 0);
      scores[i] = Math.max(scores[i], score);
    }
    const peak = Math.max(...scores);
    if (peak < policy.similarity) return { reason: "semantic_weak" };
    // Keep ties. Ambiguous broad matches naturally trigger the reduction guard.
    const floor = Math.max(policy.similarity * 0.65, peak - 0.18);
    const seeds = new Set(scores.flatMap((s, i) => (s >= floor ? [i] : [])));
    const top = [...scores].sort((a, b) => b - a);
    return {
      seeds,
      scores,
      peak,
      gap: peak - top[1],
      retrievalMs: Math.round(performance.now() - start),
    };
  } catch {
    return { reason: signal.aborted ? "semantic_timeout" : "semantic_error" };
  } finally {
    if (abort) signal.removeEventListener("abort", abort);
  }
}
