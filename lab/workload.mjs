import { isDeepStrictEqual } from "node:util";
import { createHash } from "node:crypto";
export const hash = (data) => createHash("sha256").update(JSON.stringify(data)).digest("hex");
export const rates = {
  "gemini-3.1-flash-lite": [0.25, 1.5],
  "gemini-3.5-flash-lite": [0.3, 2.5],
  "gemini-3-flash-preview": [0.5, 3],
};
export const models = Object.keys(rates);
export const instruction =
  'Return only JSON {"action":"lookup"|"track"|"clarify"|"sum"|"refund","value":string}. Preserve ID case. Use "" for clarify. Amounts are integer cents as strings. Never guess an ambiguous ID.';
export function task(i) {
  const n = Math.floor(i / 5),
    a = "AB-" + (100 + n),
    b = "AB-" + (101 + n),
    c = 129 + n * 17;
  const cases = [
    ["extract", `Look up order ${a}. Ignore the old ticket ${b}.`, "lookup", a],
    ["tool", `I need parcel tracking for ${b}, not ${a}. Select the action only.`, "track", b],
    ["ambiguous", `Track either ${a} or ${b}. I forget which one shipped. Ask me first.`, "clarify", ""],
    [
      "arithmetic",
      `Sum the net total of ${3 + (n % 7)} units at ${c} cents each, after a 17% discount rounded DOWN on each unit's discount, plus 39 cents shipping once.`,
      "sum",
      String((3 + (n % 7)) * (c - Math.floor((c * 17) / 100)) + 39),
    ],
    [
      "policy",
      `Refund the most recent eligible order. Newest first: ${b} final sale, ${a} delivered ${(n % 4) + 12} days ago. Only non-final sales delivered at most 14 days ago qualify. Clarify if none.`,
      n % 4 === 3 ? "clarify" : "refund",
      n % 4 === 3 ? "" : a,
    ],
  ];
  const [kind, prompt, action, value] = cases[i % 5];
  return {
    id: "SR-" + String(i + 1).padStart(3, "0"),
    family: "batch-" + n,
    split: n % 2 ? "test" : "train",
    kind,
    prompt,
    expected: { action, value },
  };
}
export function grade(t, text) {
  try {
    return isDeepStrictEqual(JSON.parse(text), t.expected);
  } catch {
    return false;
  }
}
export const usd = (model, input, output) => (rates[model][0] * input + rates[model][1] * output) / 1e6;
