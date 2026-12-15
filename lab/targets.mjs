import { contextPolicy } from "./context.mjs";
import { adaptivePolicy } from "./adaptive.mjs";
import { accounts } from "./accounts.mjs";
import { DEFAULT_ROUTING_CONFIG, tryRoute, estimateTokens } from "../dist/index.js";
import { models, rates } from "./workload.mjs";

const tasks = new Set([
  "chat",
  "extraction",
  "code_edit",
  "code_agent",
  "tool_agent",
  "tool_agent_parallel",
  "debug",
  "reasoning",
  "reasoning_mcq",
  "reasoning_math",
  "long_context",
  "vision",
]);
export const defaults = models.map((id) => ({
  id,
  model: id,
  contextWindow: 32768,
  maxOutputTokens: 2048,
  inputPrice: rates[id][0],
  outputPrice: rates[id][1],
  json: true,
  stream: true,
  tools: true,
  local: false,
}));

// Endpoints are fixed at startup. Request bodies never supply URLs, headers or secrets.
export function providers(config, env = process.env) {
  if (!Array.isArray(config?.targets) || !config.targets.length) throw Error("Expected targets array");
  const upstream = new Map();
  const targets = config.targets.map((t) => {
    if (
      !/^[a-zA-Z0-9][\w./:-]{0,127}$/.test(t?.id ?? "") ||
      typeof t.id !== "string" ||
      ["auto", "local", "eco", "constructor"].includes(t.id) ||
      upstream.has(t.id)
    )
      throw Error("Invalid or duplicate target id");
    if (
      typeof t.model !== "string" ||
      !t.model.trim() ||
      ![t.contextWindow, t.maxOutputTokens].every((n) => Number.isSafeInteger(n) && n > 0) ||
      ![t.inputPrice, t.outputPrice].every((n) => Number.isFinite(n) && n >= 0)
    )
      throw Error("Invalid metadata for " + t.id);
    if (
      t.preferFor !== undefined &&
      (!Array.isArray(t.preferFor) || t.preferFor.some((k) => !tasks.has(k)))
    )
      throw Error("Unknown preferred task for " + t.id);
    const base = new URL(t.baseURL);
    const local = ["127.0.0.1", "[::1]"].includes(base.hostname);
    if (
      base.username ||
      base.password ||
      base.search ||
      base.hash ||
      !(base.protocol === "https:" || (local && base.protocol === "http:"))
    )
      throw Error("Expected HTTPS or literal loopback for " + t.id);
    if (t.local !== undefined || t.apiKey !== undefined)
      throw Error("Use apiKeyEnv. Locality is inferred from the endpoint.");
    const key = t.apiKeyEnv ? env[t.apiKeyEnv] : undefined;
    if (t.apiKeyEnv && (!key || typeof key !== "string"))
      throw Error("Missing provider credential for " + t.id);
    const url = base.href.replace(/\/$/, "") + "/chat/completions";
    upstream.set(t.id, { url, key, model: t.model });
    const { id, contextWindow, maxOutputTokens, inputPrice, outputPrice } = t;
    return {
      id,
      contextWindow,
      maxOutputTokens,
      inputPrice,
      outputPrice,
      local,
      preferFor: [...(t.preferFor ?? [])],
      json: t.json === true,
      tools: t.tools === true,
      stream: t.stream === true,
    };
  });
  return {
    targets,
    context: contextPolicy(config.context, targets),
    adaptive: adaptivePolicy(config.adaptive, targets),
    identify: accounts(config.clients, targets, env),
    send: (id, body, signal) => {
      const { url, key, model } = upstream.get(id);
      return fetch(url, {
        method: "POST",
        signal,
        redirect: "error",
        headers: {
          "content-type": "application/json",
          ...(key ? { authorization: "Bearer " + key } : {}),
        },
        body: JSON.stringify({ ...body, model }),
      });
    },
  };
}

export function plan({ body, prompt, targets, breaker, scope, cap, policy, kind }) {
  const requested = body.model ?? "auto";
  const tokens = body.max_tokens ?? 128;
  const eligible = [],
    rejected = Object.create(null);
  const local = scope === "local" || requested === "local";
  const input = estimateTokens(" " + prompt);
  for (const t of targets) {
    const { id } = t;
    const cost = (input * t.inputPrice + tokens * t.outputPrice) / 1e6;
    const reason =
      local && !t.local
        ? "non_local"
        : !["auto", "eco", "local", id].includes(requested)
          ? "pinned_elsewhere"
          : !breaker.isAvailable(id)
            ? "unavailable"
            : body.stream && !t.stream
              ? "stream"
              : (body.tools || body.messages?.some((m) => m.role === "tool")) && !t.tools
                ? "tools"
                : body.response_format && !t.json
                  ? "json"
                  : tokens > t.maxOutputTokens
                    ? "output"
                    : (input + tokens) * 1.1 > t.contextWindow
                      ? "context"
                      : cap !== undefined && cost > cap
                        ? "budget"
                        : null;
    if (reason) rejected[id] = reason;
    else eligible.push({ ...t, cost });
  }
  if (!eligible.length) return { candidates: [], rejected };
  const ids = eligible.map((t) => t.id);
  const tiers = Object.fromEntries(
    Object.keys(DEFAULT_ROUTING_CONFIG.tiers).map((k) => [
      k,
      { primary: ids[0], fallback: ids.slice(1) },
    ]),
  );
  const result = tryRoute(prompt, undefined, tokens, {
    config: { ...DEFAULT_ROUTING_CONFIG, tiers, agenticTiers: null, promotions: [] },
    allowedModels: ids,
    modelPricing: new Map(eligible.map((t) => [t.id, t])),
    modelCapabilities: Object.fromEntries(
      eligible.map((t) => [t.id, { ...t, supportsTools: t.tools, supportsVision: false }]),
    ),
    requiresTools: !!body.tools,
    hasTools: !!body.tools,
    maxEstimatedCostUsd: cap,
  });
  if (!result.ok)
    return {
      candidates: [],
      rejected: { ...rejected, ...Object.fromEntries(ids.map((id) => [id, result.rejected[id]])) },
    };
  const { tier, taskType, candidates } = result.decision;
  const estimates = Object.fromEntries(eligible.map((t) => [t.id, t.cost]));
  const preferred = new Set(eligible.filter((t) => t.preferFor?.includes(taskType)).map((t) => t.id));
  let strategy = "portfolio";
  if (!["auto", "eco", "local"].includes(requested)) strategy = "pinned";
  else if (requested === "eco") {
    strategy = "estimated_cost";
    candidates.sort((a, b) => estimates[a] - estimates[b]);
  } else if (preferred.size) {
    strategy = "task_preference";
    candidates.sort((a, b) => Number(preferred.has(b)) - Number(preferred.has(a)));
  } else if (policy && candidates.length) {
    const pick = policy(kind, candidates).model;
    if (candidates.includes(pick)) {
      strategy = "training";
      candidates.unshift(...candidates.splice(candidates.indexOf(pick), 1));
    }
  }
  return { tier, taskType, strategy, estimatedInputTokens: input, candidates, estimates, rejected };
}
