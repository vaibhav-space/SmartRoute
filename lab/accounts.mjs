import { contextLearner } from "./context-learning.mjs";
import { memoryOutcomes } from "./outcomes.mjs";
import { shared } from "./shared.mjs";
import { responseCache } from "./cache.mjs";
import { createHash } from "node:crypto";
const digest = (key) => createHash("sha256").update(key).digest("hex");
const tokens = (n) => Number.isSafeInteger(n) && n >= 0;
const cost = (target, input, output) =>
  Math.ceil(input * target.inputPrice + output * target.outputPrice);

// One synchronous ledger per configured client per process. Holds are acquired
// before yielding to fetch. Recheck on every retry, even after an earlier preview.
export function accounts(clients, targets, env = process.env) {
  if (clients === undefined) return undefined;
  if (!Array.isArray(clients) || !clients.length) throw Error("Expected configured clients");
  const records = new Map();
  for (const {
    keyEnv,
    allow,
    budgetMicros,
    cacheSeconds,
    ledger,
    learning,
    contextLearning,
    learnFromChecks = false,
    minimum = 5,
  } of clients) {
    if (
      typeof learnFromChecks !== "boolean" ||
      (learnFromChecks && !learning) ||
      ![undefined, "shadow", "active"].includes(learning) ||
      !Number.isSafeInteger(minimum) ||
      minimum < 2
    )
      throw Error("Invalid learning mode or minimum");
    const key = env[keyEnv];
    if (typeof key !== "string" || !key.trim() || key !== key.trim() || records.has(digest(key)))
      throw Error("Missing or duplicate client key");
    if (
      (ledger ? budgetMicros !== undefined : !tokens(budgetMicros)) ||
      !Array.isArray(allow) ||
      !allow.length ||
      allow.some((id) => !targets.some((t) => t.id === id))
    )
      throw Error("Invalid client budget or allowlist");
    let spent = 0,
      held = 0,
      unknown = 0,
      attempts = 0,
      overruns = 0;
    const remaining = () => Math.max(0, budgetMicros - spent - held);
    const receipts = new Map();
    records.set(digest(key), {
      learning,
      contextLearner: contextLearner(contextLearning, allow, keyEnv),
      learnFromChecks,
      minimum,
      ...memoryOutcomes(),
      cache: responseCache(cacheSeconds),
      receipt: (id) => receipts.get(id),
      remember: (r) => {
        if (receipts.size >= 100) receipts.delete(receipts.keys().next().value);
        receipts.set(r.traceId, r);
      },
      targets: targets.filter((t) => allow.includes(t.id)),
      snapshot: () => ({
        limitMicros: budgetMicros,
        spentMicros: spent,
        reservedMicros: held,
        remainingMicros: remaining(),
        attempts,
        unknownUsage: unknown,
        overruns,
      }),
      reserve(amount) {
        if (!tokens(amount) || amount > remaining()) return null;
        held += amount;
        attempts++;
        let settled = false;
        return (target, usage) => {
          if (settled) throw Error("Already settled");
          settled = true;
          held -= amount;
          const input = usage?.prompt_tokens,
            output = usage?.completion_tokens;
          const charge = tokens(input) && tokens(output) ? cost(target, input, output) : null;
          const known = tokens(charge);
          if (!known) unknown++;
          if (known && charge > amount) overruns++;
          const bill = known ? charge : amount;
          spent += bill;
          return bill;
        };
      },
      ...(ledger ? shared(ledger, env) : {}),
    });
  }
  return (header) =>
    typeof header === "string" && header.startsWith("Bearer ")
      ? records.get(digest(header.slice(7)))
      : undefined;
}

export async function applyBudget(plan, account, payload) {
  const input = Buffer.byteLength(JSON.stringify(payload)) + 32;
  const remaining = (await account.snapshot()).remainingMicros;
  plan.reservations = {};
  plan.candidates = plan.candidates.filter((id) => {
    const target = account.targets.find((t) => t.id === id);
    const amount = cost(target, input, payload.max_tokens);
    plan.reservations[id] = amount;
    if (tokens(amount) && amount <= remaining) return true;
    plan.rejected[id] = "client_budget";
    return false;
  });
  plan.remainingMicros = remaining;
}
