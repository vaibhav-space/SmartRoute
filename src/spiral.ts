/**
 * Agentic Spiral Detection
 *
 * Detects multi-turn agent failure loops (error streaks, same-file edit
 * thrashing, repeated tool signatures, ping-pong alternation, and lack of
 * forward progress) so SmartRoute can escalate to a stronger model tier.
 */

export type AgentTurnEvent = {
  role: "assistant" | "tool";
  toolName?: string;
  argsSignature?: string;
  filePath?: string;
  isError?: boolean;
  madeProgress?: boolean;
};

export type SpiralReason =
  | "err_streak"
  | "same_file_thrash"
  | "repetition"
  | "ping_pong"
  | "no_progress";

export type SpiralThresholds = {
  errStreak?: number;
  sameFileEdits?: number;
  repeatWindow?: number;
  repeatMinCalls?: number;
  repeatFraction?: number;
  pingPongMinLen?: number;
  noProgressSteps?: number;
};

export type SpiralDetectionResult = {
  spiralling: boolean;
  reasons: SpiralReason[];
  metrics: {
    consecutiveErrors: number;
    maxSameFileEdits: number;
    repeatFraction: number;
    pingPongLength: number;
    stepsSinceProgress: number;
    toolCallCount: number;
  };
};

const DEFAULT_THRESHOLDS: Required<SpiralThresholds> = {
  errStreak: 3,
  sameFileEdits: 5,
  repeatWindow: 12,
  repeatMinCalls: 12,
  repeatFraction: 0.34,
  pingPongMinLen: 6,
  noProgressSteps: 15,
};

function toolSignature(turn: AgentTurnEvent): string | null {
  if (!turn.toolName) return null;
  return `${turn.toolName}:${turn.argsSignature ?? ""}`;
}

function maxRepeatFraction(signatures: string[], windowSize: number): number {
  if (signatures.length === 0) return 0;
  const window = signatures.slice(-windowSize);
  const counts = new Map<string, number>();
  let maxCount = 0;
  for (const sig of window) {
    const next = (counts.get(sig) ?? 0) + 1;
    counts.set(sig, next);
    if (next > maxCount) maxCount = next;
  }
  return maxCount / window.length;
}

function trailingPingPongLength(signatures: string[]): number {
  const n = signatures.length;
  if (n < 4) return 0;
  const a = signatures[n - 2];
  const b = signatures[n - 1];
  if (a === b) return 0;

  let len = 2;
  for (let i = n - 3; i >= 0; i--) {
    const expected = (n - 1 - i) % 2 === 0 ? b : a;
    if (signatures[i] !== expected) break;
    len++;
  }
  return len;
}

/**
 * Inspect an agent turn history and return whether the session is in a failure spiral.
 */
export function detectAgentSpiral(
  turns: readonly AgentTurnEvent[] | undefined,
  thresholds: SpiralThresholds = {},
): SpiralDetectionResult {
  if (!turns || turns.length === 0) {
    return {
      spiralling: false,
      reasons: [],
      metrics: {
        consecutiveErrors: 0,
        maxSameFileEdits: 0,
        repeatFraction: 0,
        pingPongLength: 0,
        stepsSinceProgress: 0,
        toolCallCount: 0,
      },
    };
  }

  const cfg = { ...DEFAULT_THRESHOLDS, ...thresholds };
  const signatures: string[] = [];
  const fileCounts = new Map<string, number>();
  let consecutiveErrors = 0;
  let maxConsecutiveErrors = 0;
  let maxSameFileEdits = 0;
  let stepsSinceProgress = 0;

  for (const turn of turns) {
    if (turn.isError) {
      consecutiveErrors++;
      if (consecutiveErrors > maxConsecutiveErrors) {
        maxConsecutiveErrors = consecutiveErrors;
      }
    } else if (turn.role === "tool") {
      consecutiveErrors = 0;
    }

    if (turn.madeProgress) {
      stepsSinceProgress = 0;
    } else {
      stepsSinceProgress++;
    }

    if (turn.filePath) {
      const count = (fileCounts.get(turn.filePath) ?? 0) + 1;
      fileCounts.set(turn.filePath, count);
      if (count > maxSameFileEdits) maxSameFileEdits = count;
    }

    const sig = toolSignature(turn);
    if (sig) signatures.push(sig);
  }

  const repeatFraction =
    signatures.length >= cfg.repeatMinCalls
      ? maxRepeatFraction(signatures, cfg.repeatWindow)
      : 0;
  const pingPongLength = trailingPingPongLength(signatures);

  const reasons: SpiralReason[] = [];
  if (maxConsecutiveErrors >= cfg.errStreak) reasons.push("err_streak");
  if (maxSameFileEdits >= cfg.sameFileEdits) reasons.push("same_file_thrash");
  if (repeatFraction >= cfg.repeatFraction) reasons.push("repetition");
  if (pingPongLength >= cfg.pingPongMinLen) reasons.push("ping_pong");
  if (stepsSinceProgress >= cfg.noProgressSteps) reasons.push("no_progress");

  return {
    spiralling: reasons.length > 0,
    reasons,
    metrics: {
      consecutiveErrors: maxConsecutiveErrors,
      maxSameFileEdits,
      repeatFraction,
      pingPongLength,
      stepsSinceProgress,
      toolCallCount: signatures.length,
    },
  };
}
