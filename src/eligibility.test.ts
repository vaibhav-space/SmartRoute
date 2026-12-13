import { it, expect } from "vitest";
import {
  tryRoute,
  CircuitBreaker,
  DEFAULT_ROUTING_CONFIG as config,
  DEFAULT_MODEL_CAPABILITIES as catalog,
} from "./index.js";

const modelPricing = new Map();
for (const strategy of ["rules", "portfolio"] as const) {
  it(strategy + " fails closed on total loss and impossible requests", () => {
    for (const down of [true, false]) {
      const r = tryRoute("Describe this image", undefined, down ? 512 : 1e6, {
        config: { ...config, strategy },
        modelPricing,
        hasVision: true,
        unavailableModels: down ? Object.keys(catalog) : [],
      });
      expect(r.ok).toBe(false);
    }
  });
  it(strategy + " respects an independent eligibility oracle across 5000 requests", () => {
    let seed = 789;
    const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
    const flip = () => random() < 0.5;
    const ids = ["local/a", "local/b", "local/c"];
    const tiers = { ...config.tiers, SIMPLE: { primary: ids[0], fallback: ids.slice(1) } };
    for (let i = 0; i < 5000; i++) {
      const requiresTools = flip(),
        hasVision = flip(),
        requiresStructuredOutput = flip();
      const unavailableModels = ids.filter(() => random() < 0.2);
      const modelCapabilities = Object.fromEntries(
        ids
          .filter(() => random() < 0.9)
          .map((id) => [
            id,
            {
              supportsTools: flip(),
              supportsVision: flip(),
              supportsStructuredOutput: flip(),
              contextWindow: flip() ? 2048 : 110,
              maxOutputTokens: flip() ? 512 : 99,
            },
          ]),
      );
      const expected = ids.filter((id) => {
        const m = modelCapabilities[id];
        return (
          m &&
          !unavailableModels.includes(id) &&
          m.contextWindow === 2048 &&
          m.maxOutputTokens === 512 &&
          (!requiresTools || m.supportsTools) &&
          (!hasVision || m.supportsVision) &&
          (!requiresStructuredOutput || m.supportsStructuredOutput)
        );
      });
      const all = { ...tiers, MEDIUM: tiers.SIMPLE, COMPLEX: tiers.SIMPLE, REASONING: tiers.SIMPLE };
      const r = tryRoute("hi", undefined, 100, {
        config: { ...config, tiers: all, strategy, promotions: [], agenticTiers: null },
        modelPricing,
        modelCapabilities,
        allowedModels: ids,
        unavailableModels,
        requiresTools,
        requiresStructuredOutput,
        hasVision,
      });
      const actual = r.ok ? r.decision.candidates! : [];
      if (r.ok && r.decision.model !== actual[0]) throw Error("Invalid primary");
      expect([...actual].sort()).toEqual(expected);
    }
  });
}
it("requires verified schema support and known prices under a cap", () => {
  for (const extra of [
    { requiresStructuredOutput: true },
    { maxEstimatedCostUsd: 0 },
    { allowedModels: [] },
  ])
    expect(tryRoute("hi", undefined, 100, { config, modelPricing, ...extra }).ok).toBe(false);
});
it("samples a shadow policy without changing the primary", () => {
  const opts = { config, modelPricing, requestId: "a" };
  const base = tryRoute("hi", undefined, 100, opts);
  for (const sampleRate of [0, 1]) {
    const r = tryRoute("hi", undefined, 100, {
      ...opts,
      config: { ...config, shadow: { strategy: "rules", sampleRate } },
    });
    expect(r.ok && r.decision.model).toBe(base.ok && base.decision.model);
    expect(r.ok && !!r.decision.shadow).toBe(!!sampleRate);
  }
});
it("reserves one half-open probe and releases expired leases", async () => {
  const cb = new CircuitBreaker({ now: () => 0, failureThreshold: 1, baseCooldownMs: 10 });
  cb.recordFailure("a");
  const results = await Promise.all(Array.from({ length: 100 }, async () => cb.tryAcquire("a", 10, 10)));
  expect(results.filter(Boolean)).toHaveLength(1);
  expect(cb.tryAcquire("a", 10, 20)).toBe(true);
});
