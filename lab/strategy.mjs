import { terms } from "./select.mjs";

// Rules are evidence gates, not calibrated probabilities. Check both sides of
// the conversation: an assistant may have supplied the crucial exception.
const sensitive =
  /\b(?:never|must|only|except|unless|instead|correction|corrected|updated|revised|supersedes|cancelled|canceled|replaced|changed|moved|no longer|forbidden|do not|don't|not|requires?|required|delegates?|overrides?|ignore|refund|allerg\w*|deadline|dosage|payment|permission|confidential)\b/i;
const broad =
  /\b(?:earlier|previous|before|after|latest|original|compare|both|either|between|combine|respectively|depends|based on|if|otherwise|why|explain|then|former|latter)\b/i;
export function strategy(turns, question, messages, policy) {
  const full = (reason) => ({ mode: "full", reason });
  if (messages.some((m) => m.role !== "system" && sensitive.test(m.content)) || broad.test(question))
    return full("history_risk");
  if (question.length > 512 || turns.length > 64) return full("selection_limit");
  const query = [...terms(question)].filter((w) => w.length >= 3);
  const documents = turns.map((turn) => terms(turn.map((m) => m.content).join(" ")));
  // Capture short numeric identifiers too, even if normal word filtering drops them.
  const ids = [...terms(question)].filter((w) => /\d/.test(w));
  if (/\b\d\b/.test(question)) return full("short_identifier");
  if (ids.some((id) => !documents.some((doc) => doc.has(id)))) return full("unmatched_identifier");
  if (query.length < 2) return full("underspecified");
  const rare = query.filter((w) => documents.filter((doc) => doc.has(w)).length <= turns.length / 3);
  const scores = documents.map((doc) => rare.filter((w) => doc.has(w)).length).sort((a, b) => b - a);
  if (scores[0] >= 2 && scores[0] / query.length >= 0.6 && scores[0] > scores[1])
    return { mode: "local", reason: "lexical_match" };
  if (scores[0] >= 2 && scores[0] === scores[1]) return full("competing_matches");
  if (!policy.embed) return full("encoder_unavailable");
  return { mode: "semantic", reason: "semantic_match" };
}
