import { DEFAULT_MODEL_CAPABILITIES } from "./model-capabilities.js";
import { usablePricing } from "./selector.js";
import type { RouterOptions } from "./types.js";

export class NoEligibleModelError extends Error {
  readonly code = "no_eligible_model";
  constructor(readonly rejected: Record<string, string>) {
    super("No eligible model for this request");
    this.name = "NoEligibleModelError";
  }
}

export function eligibleChain(
  ids: string[],
  options: RouterOptions,
  input: number,
  output: number,
  unavailable: readonly string[] = [],
) {
  if (!Number.isSafeInteger(output) || output < 1) throw new RangeError("Invalid output limit");
  const cap = options.maxEstimatedCostUsd;
  if (cap !== undefined && (!Number.isFinite(cap) || cap < 0))
    throw new RangeError("Invalid cost limit");
  const rejected: Record<string, string> = Object.create(null);
  function reject(id: string) {
    if (unavailable.includes(id)) return "unavailable";
    if (options.allowedModels && !options.allowedModels.includes(id)) return "outside_catalog";
    const m = options.modelCapabilities?.[id] ?? DEFAULT_MODEL_CAPABILITIES[id];
    if (!m || !Number.isFinite(m.contextWindow) || !Number.isFinite(m.maxOutputTokens)) return "unknown";
    if (options.requiresTools && m.supportsTools !== true) return "tools";
    if (options.hasVision && m.supportsVision !== true) return "vision";
    if (options.requiresStructuredOutput && m.supportsStructuredOutput !== true) return "schema";
    if (m.maxOutputTokens < output) return "output";
    if (m.contextWindow < (input + output) * 1.1) return "context";
    if (cap !== undefined) {
      const p = usablePricing(options.modelPricing.get(id));
      const cost = p && (p.flatPrice ?? (input * p.inputPrice + output * p.outputPrice) / 1e6);
      if (cost === undefined || !Number.isFinite(cost)) return "unknown_price";
      if (cost > cap) return "budget";
    }
  }
  const models = ids.filter((id) => {
    const reason = reject(id);
    if (reason) rejected[id] = reason;
    return !reason;
  });
  if (!models.length) throw new NoEligibleModelError(rejected);
  return models;
}
