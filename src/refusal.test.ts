import { describe, expect, it } from "vitest";
import { classifyResponseFailure, shouldEscalateResponse } from "./refusal.js";

describe("classifyResponseFailure", () => {
  it("detects empty responses when no tool calls exist", () => {
    expect(classifyResponseFailure({ text: "   " })).toEqual({
      failed: true,
      reason: "empty_response",
    });
    expect(classifyResponseFailure({ text: "", toolCallsCount: 1 })).toEqual({
      failed: false,
    });
  });

  it("detects missing tool calls when requiresTools is true", () => {
    expect(
      classifyResponseFailure({ text: "Sure, I can help with that.", toolCallsCount: 0 }, {
        requiresTools: true,
      }),
    ).toEqual({
      failed: true,
      reason: "missing_tool_call",
    });
  });

  it("validates structured JSON including fenced JSON blocks", () => {
    expect(
      classifyResponseFailure(
        { text: '```json\n{"ok": true}\n```' },
        { requiresStructuredOutput: true },
      ),
    ).toEqual({ failed: false });

    expect(
      classifyResponseFailure(
        { text: "Here is your JSON: {invalid}" },
        { requiresStructuredOutput: true },
      ),
    ).toEqual({ failed: true, reason: "invalid_json" });
  });

  it("detects short opening refusals without false-positiving on long essays", () => {
    expect(
      classifyResponseFailure({ text: "I'm sorry, I cannot assist with that request." }),
    ).toEqual({ failed: true, reason: "refusal" });

    const longEssay =
      "In distributed systems, consensus is subtle. I cannot stress this enough: " +
      "network partitions happen regularly. ".repeat(15);
    expect(classifyResponseFailure({ text: longEssay })).toEqual({ failed: false });
  });
});

describe("shouldEscalateResponse", () => {
  const decision = {
    model: "model-a",
    candidates: ["model-a", "model-b", "model-c"],
  };

  it("does not retry refusals as malformed output", () => {
    const result = shouldEscalateResponse({ text: "I cannot help with this." }, decision, { requiresStructuredOutput: true });
    expect(result).toEqual({ escalate: false, reason: "refusal", remainingCandidates: [] });
  });

  it("returns nextModel from candidates on contract failure", () => {
    const res = shouldEscalateResponse(
      { text: "not json" },
      decision,
      { requiresStructuredOutput: true },
      "model-a",
    );
    expect(res).toEqual({
      escalate: true,
      reason: "invalid_json",
      nextModel: "model-b",
      remainingCandidates: ["model-b", "model-c"],
    });
  });

  it("returns escalate: false when no fallback candidates remain", () => {
    const res = shouldEscalateResponse(
      { text: "" },
      decision,
      {},
      "model-c",
    );
    expect(res).toEqual({
      escalate: false,
      reason: "empty_response",
      nextModel: undefined,
      remainingCandidates: [],
    });
  });
});
