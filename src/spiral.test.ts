import { describe, expect, it } from "vitest";
import { detectAgentSpiral, type AgentTurnEvent } from "./spiral.js";
import { DEFAULT_ROUTING_CONFIG, DEFAULT_MODEL_CAPABILITIES, route } from "./index.js";

describe("detectAgentSpiral", () => {
  it("returns false for empty or healthy turn history", () => {
    expect(detectAgentSpiral(undefined).spiralling).toBe(false);
    expect(detectAgentSpiral([]).spiralling).toBe(false);

    const healthy: AgentTurnEvent[] = [
      { role: "assistant", toolName: "read_file", filePath: "a.ts", madeProgress: true },
      { role: "tool", isError: false, madeProgress: true },
      { role: "assistant", toolName: "edit_file", filePath: "a.ts", madeProgress: true },
      { role: "tool", isError: false, madeProgress: true },
    ];
    expect(detectAgentSpiral(healthy).spiralling).toBe(false);
  });

  it("detects consecutive tool error streaks", () => {
    const turns: AgentTurnEvent[] = [
      { role: "tool", isError: true },
      { role: "tool", isError: true },
      { role: "tool", isError: true },
    ];
    const result = detectAgentSpiral(turns);
    expect(result.spiralling).toBe(true);
    expect(result.reasons).toContain("err_streak");
    expect(result.metrics.consecutiveErrors).toBe(3);
  });

  it("detects same-file edit thrashing", () => {
    const turns: AgentTurnEvent[] = Array.from({ length: 5 }, () => ({
      role: "assistant" as const,
      toolName: "edit_file",
      filePath: "src/auth.ts",
    }));
    const result = detectAgentSpiral(turns);
    expect(result.spiralling).toBe(true);
    expect(result.reasons).toContain("same_file_thrash");
    expect(result.metrics.maxSameFileEdits).toBe(5);
  });

  it("detects repeated tool-call signatures in trailing window", () => {
    const turns: AgentTurnEvent[] = [
      ...Array.from({ length: 6 }, (_, i) => ({
        role: "assistant" as const,
        toolName: "read_file",
        argsSignature: `file_${i}`,
        madeProgress: true,
      })),
      ...Array.from({ length: 6 }, () => ({
        role: "assistant" as const,
        toolName: "run_test",
        argsSignature: "npm test",
      })),
    ];
    const result = detectAgentSpiral(turns);
    expect(result.spiralling).toBe(true);
    expect(result.reasons).toContain("repetition");
    expect(result.metrics.repeatFraction).toBeGreaterThanOrEqual(0.34);
  });

  it("detects ping-pong alternating tool calls", () => {
    const turns: AgentTurnEvent[] = Array.from({ length: 6 }, (_, i) => ({
      role: "assistant" as const,
      toolName: i % 2 === 0 ? "edit_file" : "run_test",
      argsSignature: i % 2 === 0 ? "a" : "b",
      madeProgress: true,
    }));
    const result = detectAgentSpiral(turns);
    expect(result.spiralling).toBe(true);
    expect(result.reasons).toContain("ping_pong");
    expect(result.metrics.pingPongLength).toBe(6);
  });

  it("detects lack of progress over 15+ steps", () => {
    const turns: AgentTurnEvent[] = Array.from({ length: 15 }, (_, i) => ({
      role: "assistant" as const,
      toolName: `tool_${i}`,
      argsSignature: `${i}`,
      madeProgress: false,
    }));
    const result = detectAgentSpiral(turns);
    expect(result.spiralling).toBe(true);
    expect(result.reasons).toContain("no_progress");
    expect(result.metrics.stepsSinceProgress).toBe(15);
  });

  it("escalates SIMPLE/MEDIUM to COMPLEX via route() while preserving REASONING", () => {
    const pricing = new Map(
      Object.keys(DEFAULT_MODEL_CAPABILITIES).map((m) => [m, { inputPrice: 1, outputPrice: 3 }]),
    );
    const spiralHistory: AgentTurnEvent[] = [
      { role: "tool", isError: true },
      { role: "tool", isError: true },
      { role: "tool", isError: true },
    ];

    const escalated = route("What is the capital of France?", undefined, 256, {
      config: DEFAULT_ROUTING_CONFIG,
      modelPricing: pricing,
      spiralHistory,
    });
    expect(escalated.tier).toBe("COMPLEX");
    expect(escalated.spiralDetected).toBe(true);
    expect(escalated.spiralReasons).toEqual(["err_streak"]);
    expect(escalated.reasoning).toContain("spiral=err_streak");

    const reasoning = route("Prove that the square root of 2 is irrational, step by step.", undefined, 4096, {
      config: DEFAULT_ROUTING_CONFIG,
      modelPricing: pricing,
      spiralHistory,
    });
    expect(reasoning.tier).toBe("REASONING");
    expect(reasoning.spiralDetected).toBe(true);
  });
});
