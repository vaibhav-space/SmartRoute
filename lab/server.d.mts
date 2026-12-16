import type { Server } from "node:http";
export interface Target {
  id: string;
  baseURL: string;
  model: string;
  apiKeyEnv?: string;
  contextWindow: number;
  maxOutputTokens: number;
  /** USD per million input tokens. */
  inputPrice: number;
  /** USD per million output tokens. */
  outputPrice: number;
  stream?: boolean;
  json?: boolean;
  tools?: boolean;
  preferFor?: import("../dist/index.js").TaskType[];
}
export interface ContextSnapshot {
  version: 1;
  check: string;
  rows: Array<{
    model: string;
    group: "lexical_match" | "semantic_match";
    strategy: "local" | "semantic";
    pairs: number;
    passed: number;
    fullPassed: number;
    regressions: number;
    saved: number;
  }>;
}
export type Client = {
  contextLearning?: {
    check: string;
    mode?: "shadow" | "active" | "frozen";
    minimum?: number;
    seed?: ContextSnapshot;
    /** Dedicated caller-owned SQLite connection. Use with shadow or active, without seed. */
    storage?: {
      database: { exec(sql: string): void; prepare(sql: string): unknown };
      namespace: string;
      secret: string;
    };
    tradeoff?: { valueMicros?: number; risk?: number; maxLoss?: number };
  };
  keyEnv: string;
  allow: string[];
  /** Optional per-client cache lifetime in seconds. */
  cacheSeconds?: number;
  learning?: "shadow" | "active";
  learnFromChecks?: boolean;
  minimum?: number;
} & (
  | { budgetMicros: number; ledger?: never }
  | { ledger: { url: string; account: string; keyEnv?: string }; budgetMicros?: never }
);
export type Verdict = "accept" | "retry" | "stop";
export type AnswerCheck = (request: {
  model: string;
  messages: ReadonlyArray<{ role: string; content: string | null }>;
  message: { content: string | null; tool_calls?: unknown[] };
  signal: AbortSignal;
}) => Verdict | Promise<Verdict>;
export interface GatewayConfig {
  targets: Target[];
  clients?: Client[];
  /** Weakest to strongest, including every target once. Defaults to preview only. */
  adaptive?: {
    order: string[];
    mode?: "shadow" | "active";
    pair?: PairRouter;
    retryRate?: number;
    maxRetryInputTokens?: number;
    /** Permit the next strongest eligible backup when a named application check is active. */
    verifiedFallback?: boolean;
  };
  /** Models receiving compacted history. Default mode is full. */
  context?: {
    targets: string[];
    summarizer?: string;
    mode?: "full" | "auto" | "local" | "semantic" | "adaptive" | "learned" | "balanced" | "evidence";
    /** Trusted batch encoder. Receives question followed by historical chunks. */
    embed?: (texts: string[], signal: AbortSignal) => Promise<ArrayLike<number>[]>;
    similarity?: number;
    /** Set false to preserve the original system prompt in evidence mode. */
    grounding?: boolean;
    keepTurns?: number;
    maxSummaryTokens?: number;
  };
  maxConcurrent?: number;
  deadlineMs?: number;
  checks?: Record<string, AnswerCheck>;
  requiredCheck?: string;
}
export function createGateway(config: GatewayConfig): Server & { drain(): Promise<void> };

export function discover(options?: {
  baseURL?: string;
  apiKeyEnv?: string;
  format?: "openai" | "ollama";
}): Promise<{ targets: Target[] }>;

export interface PairRouter {
  readonly weak: string;
  readonly strong: string;
  readonly samples: number;
  predict(
    text: string,
    signal?: AbortSignal,
  ): Promise<{
    matched: number;
    decision: "abstain" | "promote" | "keep";
    lift?: number;
    weakFailureRate?: number;
  }>;
}
export function trainPairRouter(options: {
  weak: string;
  strong: string;
  rows: ReadonlyArray<{ prompt: string; split: string; model: string; passed: boolean }>;
  embed: (text: string, signal?: AbortSignal) => ArrayLike<number> | Promise<ArrayLike<number>>;
  minimum?: number;
  neighbors?: number;
  similarity?: number;
  threshold?: number;
}): Promise<PairRouter>;

/** Evaluate one preselected policy against a fixed independent holdout. */
export function contextGate(
  rows: ReadonlyArray<{
    id: string;
    baseline: { passed: boolean; micros: number };
    candidate: { passed: boolean; micros: number };
  }>,
  options?: { maxRegression?: number; minSavings?: number; confidence?: number },
): {
  pass: boolean;
  reasons: Array<"regression_risk" | "insufficient_savings">;
  cases: number;
  baselinePassed: number;
  regressions: number;
  wins: number;
  upperRegression: number;
  confidence: number;
  maxRegression: number;
  baselineMicros: number;
  candidateMicros: number;
  savings: number | null;
  minSavings: number;
};
