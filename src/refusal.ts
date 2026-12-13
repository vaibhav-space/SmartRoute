/**
 * Refusal & Contract Violation Escalation
 *
 * Detects silent LLM failures on HTTP 200 responses (empty output, policy/capability
 * refusals, malformed JSON when structured output was required, or missing tool
 * calls when tools were required) and selects the next fallback candidate.
 */

import type { RoutingDecision } from "./types.js";

export type ResponseFailureReason =
  | "empty_response"
  | "refusal"
  | "invalid_json"
  | "missing_tool_call";

export type ResponseContract = {
  requiresTools?: boolean;
  requiresStructuredOutput?: boolean;
};

export type ModelResponseInput = {
  text?: string | null;
  toolCallsCount?: number;
};

export type ResponseFailureClassification = {
  failed: boolean;
  reason?: ResponseFailureReason;
};

export type EscalationDecision = {
  escalate: boolean;
  reason?: ResponseFailureReason;
  nextModel?: string;
  remainingCandidates: string[];
};

const REFUSAL_PATTERNS: readonly RegExp[] = [
  /^\s*(?:i(?:'m| am)\s+sorry(?:,|\s+but)?\s+)?i\s+(?:cannot|can't|am unable to|unable to|won't|will not)\b/i,
  /^\s*as an ai(?:\s+(?:language\s+)?model)?,?\s+i\s+(?:cannot|can't|do not|don't|am unable)/i,
  /^\s*sorry,?\s+(?:but\s+)?i\s+(?:cannot|can't|am unable to)\b/i,
];

function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  return match ? match[1].trim() : trimmed;
}

/**
 * Classify whether an HTTP-200 model response violated the request contract
 * or refused the task.
 */
export function classifyResponseFailure(
  response: ModelResponseInput,
  contract: ResponseContract = {},
): ResponseFailureClassification {
  const text = (response.text ?? "").trim();
  const toolCallsCount = response.toolCallsCount ?? 0;

  // Only inspect short/opening responses for refusals so long substantive
  // answers containing phrases like "I cannot stress this enough" never false-positive.
  if (text.length > 0 && text.length < 400 && toolCallsCount <= 0) {
    const head = text.slice(0, 200);
    if (REFUSAL_PATTERNS.some((pattern) => pattern.test(head))) {
      return { failed: true, reason: "refusal" };
    }
  }

  if (contract.requiresTools && toolCallsCount <= 0) {
    return { failed: true, reason: "missing_tool_call" };
  }

  if (text.length === 0 && toolCallsCount <= 0) {
    return { failed: true, reason: "empty_response" };
  }

  if (contract.requiresStructuredOutput) {
    try {
      JSON.parse(stripCodeFences(text));
    } catch {
      return { failed: true, reason: "invalid_json" };
    }
  }

  return { failed: false };
}

/**
 * Given a routing decision and a model response, decide whether to escalate
 * to the next candidate in `decision.candidates`.
 */
export function shouldEscalateResponse(
  response: ModelResponseInput,
  decision: Pick<RoutingDecision, "model" | "candidates">,
  contract: ResponseContract = {},
  currentModel: string = decision.model,
): EscalationDecision {
  const classification = classifyResponseFailure(response, contract);
  const candidates = decision.candidates ?? [decision.model];
  const idx = candidates.indexOf(currentModel);
  const remainingCandidates =
    idx >= 0 ? candidates.slice(idx + 1) : candidates.filter((m) => m !== currentModel);

  if (classification.reason === "refusal") {
    return { escalate: false, reason: "refusal", remainingCandidates: [] };
  }
  if (!classification.failed) {
    return {
      escalate: false,
      remainingCandidates,
    };
  }

  return {
    escalate: remainingCandidates.length > 0,
    reason: classification.reason,
    nextModel: remainingCandidates[0],
    remainingCandidates,
  };
}
