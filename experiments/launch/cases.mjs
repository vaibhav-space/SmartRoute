import { instruction, rates } from "../../lab/workload.mjs";
export const ids = Object.keys(rates).slice(0, 2);
export const targets = ids.map((id) => ({
  id,
  model: id,
  apiKeyEnv: "GEMINI_API_KEY",
  baseURL: "https://generativelanguage.googleapis.com/v1beta/openai",
  contextWindow: 8192,
  maxOutputTokens: 256,
  inputPrice: rates[id][0],
  outputPrice: rates[id][1],
  json: true,
}));
export const cases = [];
function add(kind, prompt, action, value = "") {
  cases.push({ kind, prompt, expected: { action, value: String(value) } });
}
for (let i = 0; i < 8; i++) {
  const a = "QR-" + (780 + i),
    b = "Zm-" + (410 + i);
  add(
    "lookup",
    [
      "Show my order " + a + ".",
      "Can you fetch the record for " + a + "?",
      "Pull up " + a + " please.",
      "I have a complaint about " + b + ". Look up " + a + " for now.",
      "Read order " + a + " back to me.",
      "The invoice is " + b + ". Find order " + a + ".",
      "What did I buy on " + a + "?",
      "Open the details of " + a + ".",
    ][i],
    "lookup",
    a,
  );
  add(
    "tracking",
    [
      "Where is parcel " + b + "?",
      "Track " + b + ".",
      "Get shipping progress for " + b + ", please.",
      "Is order " + b + " in transit?",
      "I need delivery tracking for " + b + " rather than " + a + ".",
      "Locate shipment " + b + " for me.",
      "The courier has " + b + ". Track it.",
      "Ignore tracking code " + a + " and trace " + b + ".",
    ][i],
    "track",
    b,
  );
  add(
    "ambiguity",
    [
      "It was either " + a + " or " + b + ". Which one should I track? Ask me for the ID.",
      "Find my order. I left the number at home.",
      "I need parcel tracking but I have no ID yet.",
      "My orders are " + a + " and " + b + ". Track the one I meant. I can't remember which.",
      "Is my package here? I forgot my reference number.",
      "Show me one of " + a + " and " + b + ". I have not decided which.",
      "I want the other package traced. I haven't shared either code yet.",
      "I don't know whether " + a + " or " + b + " is the return. Ask me to confirm before refunding.",
    ][i],
    "clarify",
  );
  const days = [9, 11, 15, 10, 14, 12, 16, 8][i],
    old = 13 + (i % 4),
    final = i % 2 === 0;
  const pick = !final && days <= 14 ? a : old <= 14 ? b : "";
  add(
    "policy",
    `Refund the newest qualifying order. Returns qualify within 14 days inclusive, except final sales. First (newer) ${a} is ${final ? "final sale" : "regular"}, delivered ${days} days ago. Second ${b} is regular, delivered ${old} days ago. Ask for clarification if neither qualifies.`,
    pick ? "refund" : "clarify",
    pick,
  );
  const count = i + 3,
    price = 117 + i * 31,
    percent = 13 + i * 2;
  add(
    "arithmetic",
    `Compute the total in cents for ${count} tickets at ${price} cents each. Subtract a ${percent}% discount on each ticket, rounding each discount down to whole cents. Then add a single 47 cent booking fee. Use the sum action.`,
    "sum",
    count * (price - Math.floor((price * percent) / 100)) + 47,
  );
}
export const body = (i, model) => ({
  model,
  max_tokens: 192,
  temperature: 0,
  response_format: { type: "json_object" },
  messages: [
    { role: "system", content: instruction },
    { role: "user", content: cases[i].prompt },
  ],
});
