import { providers } from "./targets.mjs";
import { gateway } from "./gateway.mjs";

/** Node entry point. Constructing the server never binds a port. */
export function createGateway({
  targets,
  clients,
  adaptive,
  context,
  maxConcurrent,
  checks = {},
  requiredCheck,
  deadlineMs = 30000,
}) {
  if (!Number.isSafeInteger(deadlineMs) || deadlineMs < 100 || deadlineMs > 300000)
    throw Error("Deadline must be 100–300000ms");
  if (
    !checks ||
    typeof checks !== "object" ||
    Array.isArray(checks) ||
    Object.entries(checks).some(
      ([name, fn]) => !/^[a-zA-Z0-9_-]{1,64}$/.test(name) || typeof fn !== "function",
    )
  )
    throw Error("Invalid checks");
  if (requiredCheck !== undefined && !Object.hasOwn(checks, requiredCheck))
    throw Error("Unknown required check");
  return gateway({
    ...providers({ targets, clients, adaptive, context }),
    maxConcurrent,
    deadline: deadlineMs,
    checks: { ...checks },
    requiredCheck,
  });
}

export { discover } from "./discover.mjs";

export { trainPairRouter } from "./pairs.mjs";

export { contextGate } from "./context-gate.mjs";
