/**
 * Smart Router Entry Point
 *
 * Classifies requests and routes to the cheapest capable model.
 * Delegates to pluggable RouterStrategy (default: PortfolioStrategy).
 */

import { NoEligibleModelError } from "./eligibility.js";
export { NoEligibleModelError };
import type { RoutingDecision, RouterOptions } from "./types.js";
import { getStrategy, registerStrategy } from "./strategy.js";
import { PortfolioStrategy } from "./portfolio.js";

// Register here instead of strategy.ts so PortfolioStrategy can reuse the
// stable RulesStrategy without introducing a module cycle.
registerStrategy(new PortfolioStrategy());

/**
 * Route a request to the cheapest capable model.
 * Delegates to the configured strategy (PortfolioStrategy by default).
 */
export function route(
  prompt: string,
  systemPrompt: string | undefined,
  maxOutputTokens: number,
  options: RouterOptions,
): RoutingDecision {
  const strategy = getStrategy(options.config.strategy ?? "portfolio");
  const decision = strategy.route(prompt, systemPrompt, maxOutputTokens, options);
  const shadow = options.config.shadow;
  if (shadow) {
    let hash = 2166136261;
    for (const c of options.requestId ?? prompt) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
    if ((hash >>> 0) / 2 ** 32 < (shadow.sampleRate ?? 1)) {
      const other = tryRoute(prompt, systemPrompt, maxOutputTokens, {
        ...options,
        config: { ...options.config, strategy: shadow.strategy, shadow: undefined },
      });
      decision.shadow = { strategy: shadow.strategy, model: other.ok ? other.decision.model : null };
    }
  }
  return decision;
}

export function tryRoute(
  ...args: Parameters<typeof route>
):
  | { ok: true; decision: RoutingDecision }
  | { ok: false; code: "no_eligible_model"; rejected: Record<string, string> } {
  try {
    return { ok: true, decision: route(...args) };
  } catch (error) {
    if (!(error instanceof NoEligibleModelError)) throw error;
    return { ok: false, code: error.code, rejected: error.rejected };
  }
}

export { getStrategy, registerStrategy, applyUnavailableModels } from "./strategy.js";
export { RulesStrategy } from "./strategy.js";
export { PortfolioStrategy } from "./portfolio.js";
export { classifyByRules } from "./rules.js";
export { inferToolRequirement } from "./tool-intent.js";
export { estimateTokens } from "./tokens.js";
export { MODEL_KINDS, parseModelCatalog, toRoutingCatalog } from "./catalog.js";
export type {
  ModelKind,
  CatalogPricing,
  CatalogModel,
  ModelCatalog,
  CatalogRoutingOptions,
  RoutingCatalog,
} from "./catalog.js";
export {
  getFallbackChain,
  getFallbackChainFiltered,
  filterByToolCalling,
  filterByVision,
  filterByExcludeList,
  filterCandidatesByCapacity,
  calculateModelCost,
} from "./selector.js";
export { DEFAULT_ROUTING_CONFIG } from "./config.js";
export { DEFAULT_MODEL_CAPABILITIES } from "./model-capabilities.js";
export { LIVE_MODEL_PROFILES, HISTORICAL_MODEL_PROFILES } from "./model-profiles.js";
export { detectAgentSpiral } from "./spiral.js";
export type { AgentTurnEvent, SpiralReason, SpiralThresholds, SpiralDetectionResult } from "./spiral.js";
export { CircuitBreaker } from "./circuit-breaker.js";
export type { CircuitState, CircuitBreakerOptions } from "./circuit-breaker.js";
export { classifyResponseFailure, shouldEscalateResponse } from "./refusal.js";
export type {
  ResponseFailureReason,
  ResponseContract,
  ModelResponseInput,
  ResponseFailureClassification,
  EscalationDecision,
} from "./refusal.js";
export type {
  RoutingDecision,
  Tier,
  TaskType,
  RoutingConfig,
  RouterOptions,
  RouterStrategy,
} from "./types.js";
export type { ModelPricing } from "./selector.js";
export type { ModelCapabilities } from "./model-capabilities.js";
export type { ModelPerformanceProfile } from "./model-profiles.js";

export { runCascade } from "./cascade.js";
export type { Attempt, CascadeResult, Check, TraceStep } from "./cascade.js";
