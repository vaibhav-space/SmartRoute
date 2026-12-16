// A pair is one verified full answer and one verified compressed answer for
// the same request. Exported snapshots contain aggregate counters only.
import { sqliteEvidence } from "./context-sqlite.mjs";
import { balance, preferences } from "./balance.mjs";
import { createHmac, randomBytes } from "node:crypto";
const strategies = ["local", "semantic"];
const groups = ["lexical_match", "semantic_match"];
const key = (model, group, mode) => JSON.stringify([model, group, mode]);
export function contextLearner(config, allow, client) {
  if (config === undefined) return;
  const { mode = "shadow", minimum = 5, check, seed } = config ?? {};
  if (
    !["shadow", "active", "frozen"].includes(mode) ||
    !Number.isSafeInteger(minimum) ||
    minimum < 2 ||
    typeof check !== "string" ||
    !/^[-\w]{1,64}$/.test(check)
  )
    throw Error("Invalid context learning configuration");
  const settings = preferences(config.tradeoff);
  const { storage } = config;
  if (storage !== undefined && (seed !== undefined || mode === "frozen" || !storage))
    throw Error("Use a snapshot instead of live storage for frozen context learning");
  const store = storage && sqliteEvidence(storage, client, check, allow);
  const stats = new Map(),
    pending = new Map(),
    secret = store?.digestKey ?? randomBytes(32);
  if (seed !== undefined) {
    if (seed?.version !== 1 || seed.check !== check || !Array.isArray(seed.rows))
      throw Error("Invalid context snapshot");
    for (const { model, group, strategy, pairs, passed, fullPassed, regressions, saved } of seed.rows) {
      const id = key(model, group, strategy);
      if (
        stats.has(id) ||
        !allow.includes(model) ||
        !groups.includes(group) ||
        !strategies.includes(strategy) ||
        ![pairs, passed, fullPassed, regressions].every(
          (n) => Number.isSafeInteger(n) && n >= 0 && n < 1e9,
        ) ||
        !pairs ||
        regressions > Math.min(fullPassed, pairs - passed) ||
        regressions < fullPassed - passed ||
        passed > pairs ||
        fullPassed > pairs ||
        !Number.isFinite(saved) ||
        saved < 0 ||
        saved > pairs
      )
        throw Error("Invalid context evidence");
      stats.set(id, { model, group, strategy, pairs, passed, fullPassed, regressions, saved });
    }
  }
  const read = () => (store ? store.rows() : Array.from(stats.values(), (r) => ({ ...r })));
  const candidatesFor = (model, group) => {
    if (!store) return strategies.map((s) => stats.get(key(model, group, s))).filter(Boolean);
    try {
      const rows = read().filter((r) => r.model === model && r.group === group);
      return strategies.map((s) => rows.find((r) => r.strategy === s)).filter(Boolean);
    } catch {
      return null;
    }
  };
  const unavailable = (group) => ({
    mode,
    group,
    minimum,
    suggested: "full",
    evidence: [],
    unavailable: true,
  });
  return {
    mode,
    check,
    snapshot: () => ({ version: 1, check, rows: read() }),
    record({ model, group, applied, payload, passed, saving }) {
      if (
        mode === "frozen" ||
        !groups.includes(group) ||
        !allow.includes(model) ||
        typeof passed !== "boolean" ||
        !["full", ...strategies].includes(applied)
      )
        return;
      const hash = createHmac("sha256", secret)
        .update(JSON.stringify([model, group, payload]))
        .digest("hex");
      if (store) return store.record(hash, model, group, applied, passed, saving);
      if (!pending.has(hash) && pending.size >= 512) pending.delete(pending.keys().next().value);
      const pair = pending.get(hash) ?? {};
      if (pair[applied]) return;
      pair[applied] = { passed, saving };
      pending.set(hash, pair);
      for (const strategy of strategies) {
        const observation = pair[strategy];
        if (!pair.full || !observation || observation.used) continue;
        observation.used = true;
        const id = key(model, group, strategy);
        const row = stats.get(id) ?? {
          model,
          group,
          strategy,
          pairs: 0,
          passed: 0,
          fullPassed: 0,
          regressions: 0,
          saved: 0,
        };
        row.pairs++;
        row.passed += Number(observation.passed);
        row.fullPassed += Number(pair.full.passed);
        row.regressions += Number(pair.full.passed && !observation.passed);
        row.saved += observation.saving;
        stats.set(id, row);
      }
    },
    balance(model, group, savings) {
      const rows = candidatesFor(model, group);
      if (!rows) return unavailable(group);
      return { mode, group, minimum, ...balance(rows, savings, minimum, settings) };
    },
    decide(model, group) {
      const all = candidatesFor(model, group);
      if (!all) return unavailable(group);
      const rows = all.filter((r) => r.pairs >= minimum);
      const candidates = rows.filter((r) => r.regressions === 0 && r.passed > 0);
      // Shrink small-sample gains toward zero. On ties prefer more input saved.
      const lift = (r) => (r.passed - r.fullPassed) / (r.pairs + 2);
      candidates.sort((a, b) => lift(b) - lift(a) || b.saved / b.pairs - a.saved / a.pairs);
      return {
        mode,
        group,
        minimum,
        suggested: candidates[0]?.strategy ?? (rows.length ? "full" : "adaptive"),
        evidence: rows.map(({ strategy, pairs, passed, fullPassed, regressions, saved }) => ({
          strategy,
          pairs,
          passed,
          fullPassed,
          regressions,
          meanReduction: saved / pairs,
        })),
      };
    },
  };
}
