import { describe, expect, it } from "vitest";
import { CircuitBreaker } from "./circuit-breaker.js";
import { DEFAULT_ROUTING_CONFIG, DEFAULT_MODEL_CAPABILITIES, route } from "./index.js";

describe("CircuitBreaker", () => {
  it("opens after reaching failureThreshold and transitions to HALF_OPEN after cooldown", () => {
    let now = 1_000;
    const cb = new CircuitBreaker({
      failureThreshold: 3,
      baseCooldownMs: 10_000,
      maxCooldownMs: 60_000,
      now: () => now,
    });

    expect(cb.getState("openai/gpt-5.6-luna")).toBe("CLOSED");
    expect(cb.recordFailure("openai/gpt-5.6-luna")).toBe("CLOSED");
    expect(cb.recordFailure("openai/gpt-5.6-luna")).toBe("CLOSED");
    expect(cb.recordFailure("openai/gpt-5.6-luna")).toBe("OPEN");

    expect(cb.isAvailable("openai/gpt-5.6-luna")).toBe(false);
    expect(cb.getUnavailableModels()).toEqual(["openai/gpt-5.6-luna"]);

    // Advance past cooldown -> HALF_OPEN (available for probe)
    now += 10_000;
    expect(cb.getState("openai/gpt-5.6-luna")).toBe("HALF_OPEN");
    expect(cb.isAvailable("openai/gpt-5.6-luna")).toBe(true);
    expect(cb.getUnavailableModels()).toEqual([]);
  });

  it("doubles cooldown on repeated trips up to maxCooldownMs and resets on success", () => {
    let now = 0;
    const cb = new CircuitBreaker({
      failureThreshold: 1,
      baseCooldownMs: 5_000,
      maxCooldownMs: 12_000,
      now: () => now,
    });

    cb.recordFailure("anthropic/claude-sonnet-5"); // trip 1: 5s
    expect(cb.isAvailable("anthropic/claude-sonnet-5", 4_999)).toBe(false);
    expect(cb.isAvailable("anthropic/claude-sonnet-5", 5_000)).toBe(true);

    now = 5_000;
    cb.recordFailure("anthropic/claude-sonnet-5"); // trip 2: 10s
    expect(cb.isAvailable("anthropic/claude-sonnet-5", 14_999)).toBe(false);
    expect(cb.isAvailable("anthropic/claude-sonnet-5", 15_000)).toBe(true);

    now = 15_000;
    cb.recordFailure("anthropic/claude-sonnet-5"); // trip 3: capped at 12s
    expect(cb.isAvailable("anthropic/claude-sonnet-5", 26_999)).toBe(false);
    expect(cb.isAvailable("anthropic/claude-sonnet-5", 27_000)).toBe(true);

    cb.recordSuccess("anthropic/claude-sonnet-5");
    expect(cb.getState("anthropic/claude-sonnet-5")).toBe("CLOSED");
    expect(cb.getUnavailableModels()).toEqual([]);
  });

  it("excludes OPEN models from route() candidates automatically", () => {
    const pricing = new Map(
      Object.keys(DEFAULT_MODEL_CAPABILITIES).map((m) => [m, { inputPrice: 1, outputPrice: 3 }]),
    );
    const baseline = route("What is the capital of France?", undefined, 256, {
      config: DEFAULT_ROUTING_CONFIG,
      modelPricing: pricing,
    });

    const now = 10_000;
    const cb = new CircuitBreaker({ failureThreshold: 1, baseCooldownMs: 30_000, now: () => now });
    cb.recordFailure(baseline.model, now);

    const rerouted = route("What is the capital of France?", undefined, 256, {
      config: DEFAULT_ROUTING_CONFIG,
      modelPricing: pricing,
      circuitBreaker: cb,
      now: new Date(now),
    });

    expect(rerouted.model).not.toBe(baseline.model);
    expect(rerouted.candidates).not.toContain(baseline.model);
  });
});
