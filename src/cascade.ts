/** A provider reports actual usage in integer millionths of a dollar. */
export type Attempt<T> = {
  value: T;
  costMicros: number;
  terminal?: boolean;
};
export type Check = { pass: boolean; reason: string };
export type TraceStep = {
  model: string;
  status: "accepted" | "rejected" | "terminal";
  reason: string;
  costMicros: number;
};
export type CascadeResult<T> = {
  steps: TraceStep[];
  spentMicros: number;
} & (
  | { ok: true; model: string; value: T }
  | { ok: false; reason: "exhausted" | "budget" | "terminal" | "overrun" }
);

function money(value: number) {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new RangeError("Expected nonnegative integer microdollars");
  return value;
}

/**
 * Try each eligible candidate at most once. Verify before returning any output.
 * Reserve a host-supplied upper bound before dispatch. Errors propagate: an
 * interrupted upstream may already have billed the caller. Use read-only work.
 */
export async function runCascade<T>(options: {
  candidates: readonly string[];
  maxAttempts: number;
  budgetMicros: number;
  reserveMicros: (model: string) => number;
  invoke: (model: string, signal?: AbortSignal) => Promise<Attempt<T>>;
  verify: (value: T) => Check | Promise<Check>;
  signal?: AbortSignal;
}): Promise<CascadeResult<T>> {
  const { candidates, maxAttempts, budgetMicros, reserveMicros, invoke, verify, signal } = options;
  money(budgetMicros);
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1)
    throw new RangeError("Invalid attempt limit");
  const steps: TraceStep[] = [];
  let spentMicros = 0;
  let skipped = false;
  for (const model of new Set(candidates)) {
    signal?.throwIfAborted();
    if (steps.length >= maxAttempts) break;
    const reserved = money(reserveMicros(model));
    if (reserved > budgetMicros - spentMicros) {
      skipped = true;
      continue;
    }
    const { value, costMicros, terminal } = await invoke(model, signal);
    spentMicros = money(spentMicros + money(costMicros));
    signal?.throwIfAborted();
    if (costMicros > reserved || terminal) {
      const reason = costMicros > reserved ? "overrun" : "terminal";
      steps.push({ model, costMicros, status: "terminal", reason });
      return { ok: false, reason, steps, spentMicros };
    }
    const check = await verify(value);
    signal?.throwIfAborted();
    steps.push({
      model,
      costMicros,
      status: check.pass === true ? "accepted" : "rejected",
      reason: check.reason,
    });
    if (check.pass === true) return { ok: true, model, value, steps, spentMicros };
  }
  return { ok: false, reason: skipped ? "budget" : "exhausted", steps, spentMicros };
}
