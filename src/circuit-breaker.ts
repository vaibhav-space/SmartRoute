/**
 * In-Memory Model Circuit Breaker
 *
 * Tracks per-model failures with exponential cooldown backoff so hosts get
 * automatic failover without external databases or network calls.
 */

export type CircuitState = "CLOSED" | "OPEN" | "HALF_OPEN";

export type CircuitBreakerOptions = {
  /** Consecutive failures before opening the circuit. Default: 3 */
  failureThreshold?: number;
  /** Initial cooldown in milliseconds when the circuit opens. Default: 30_000 */
  baseCooldownMs?: number;
  /** Maximum cooldown cap in milliseconds. Default: 300_000 */
  maxCooldownMs?: number;
  /** Clock function for deterministic testing. Default: Date.now */
  now?: () => number;
};

type ModelCircuit = {
  consecutiveFailures: number;
  trips: number;
  probeUntil?: number;
  openUntilMs: number | null;
};

export class CircuitBreaker {
  private readonly failureThreshold: number;
  private readonly baseCooldownMs: number;
  private readonly maxCooldownMs: number;
  private readonly clock: () => number;
  private readonly circuits = new Map<string, ModelCircuit>();

  constructor(options: CircuitBreakerOptions = {}) {
    this.failureThreshold = Math.max(1, options.failureThreshold ?? 3);
    this.baseCooldownMs = Math.max(1, options.baseCooldownMs ?? 30_000);
    this.maxCooldownMs = Math.max(this.baseCooldownMs, options.maxCooldownMs ?? 300_000);
    this.clock = options.now ?? (() => Date.now());
  }

  /** Record a failed call (e.g., 429, 5xx, timeout) for a model. */
  recordFailure(modelId: string, nowMs: number = this.clock()): CircuitState {
    const entry = this.circuits.get(modelId) ?? {
      consecutiveFailures: 0,
      trips: 0,
      openUntilMs: null,
    };

    delete entry.probeUntil;
    entry.consecutiveFailures += 1;
    if (entry.consecutiveFailures >= this.failureThreshold) {
      entry.trips += 1;
      const backoff = Math.min(this.maxCooldownMs, this.baseCooldownMs * Math.pow(2, entry.trips - 1));
      entry.openUntilMs = nowMs + backoff;
    }

    this.circuits.set(modelId, entry);
    return this.getState(modelId, nowMs);
  }

  /** Record a successful call, closing the circuit and resetting backoff. */
  recordSuccess(modelId: string): void {
    this.circuits.delete(modelId);
  }

  /** Return the current circuit state for a model. */
  getState(modelId: string, nowMs: number = this.clock()): CircuitState {
    const entry = this.circuits.get(modelId);
    if (!entry || entry.openUntilMs === null) return "CLOSED";
    return nowMs < entry.openUntilMs ? "OPEN" : "HALF_OPEN";
  }

  /** Reserve a recovery probe synchronously before dispatch, once per process. */
  tryAcquire(modelId: string, leaseMs = 30_000, nowMs = this.clock()): boolean {
    if (!Number.isFinite(leaseMs) || leaseMs <= 0) throw new RangeError("Invalid lease");
    if (!this.isAvailable(modelId, nowMs)) return false;
    if (this.getState(modelId, nowMs) === "HALF_OPEN") {
      this.circuits.get(modelId)!.probeUntil = nowMs + leaseMs;
    }
    return true;
  }

  isAvailable(modelId: string, nowMs: number = this.clock()): boolean {
    return (
      this.getState(modelId, nowMs) !== "OPEN" &&
      (this.circuits.get(modelId)?.probeUntil ?? -Infinity) <= nowMs
    );
  }

  /** Return all model IDs whose circuits are currently OPEN. */
  getUnavailableModels(nowMs: number = this.clock()): string[] {
    const unavailable: string[] = [];
    for (const modelId of this.circuits.keys()) {
      if (!this.isAvailable(modelId, nowMs)) {
        unavailable.push(modelId);
      }
    }
    return unavailable;
  }

  /** Reset one model's circuit or all circuits. */
  reset(modelId?: string): void {
    if (modelId !== undefined) {
      this.circuits.delete(modelId);
    } else {
      this.circuits.clear();
    }
  }
}
