# SmartRoute TypeScript reference

## Library migration to 0.4

Both built-in strategies now enforce the same eligibility checks. `route()` throws `NoEligibleModelError` on exhaustion. Use `tryRoute()` for a discriminated result. Only dispatch from `decision.candidates`. The other tier configurations are classification metadata. Pass `allowedModels` for a restricted catalog and `maxEstimatedCostUsd` for a per-attempt estimate based on prompt tokens and the output cap. Verified structured output requires explicit `supportsStructuredOutput: true` in host metadata. The CLI accepts repeated `--schema-model <id>` assertions with `--structured`. Shadow comparisons use `config.shadow` and return `decision.shadow` without inference.

```ts
import { tryRoute, DEFAULT_ROUTING_CONFIG } from "smartroute";

const result = tryRoute("Describe the photo", undefined, 1_000_000, {
  config: DEFAULT_ROUTING_CONFIG,
  modelPricing: new Map(),
  hasVision: true,
});
if (!result.ok) console.log(result.code, result.rejected);
```

## Library example

**Requirements:** Node.js `>=20.19.0`

```ts
import { DEFAULT_ROUTING_CONFIG, route } from "smartroute";

const modelPricing = new Map([
  ["google/gemini-3.5-flash-lite", { inputPrice: 0.3, outputPrice: 2.5 }],
  ["anthropic/claude-sonnet-5", { inputPrice: 2.0, outputPrice: 10.0 }],
  ["openai/gpt-5.6-luna", { inputPrice: 0.2, outputPrice: 1.2 }],
]);

const decision = route(
  "Cancel order B-42 and book the 9am flight to SFO.",
  undefined,
  512,
  {
    config: DEFAULT_ROUTING_CONFIG,
    modelPricing,
    routingProfile: "auto",
    hasTools: true,
    requiresTools: true,
    toolCount: 4,
    toolNames: ["cancel_order", "book_flight", "search_flights", "get_user"],
  },
);

console.log(decision.model);      // Primary selected model
console.log(decision.candidates); // Ordered fallback chain for 5xx/timeout recovery
console.log(decision.tier);       // "SIMPLE" | "MEDIUM" | "COMPLEX" | "REASONING"
console.log(decision.taskType);   // e.g. "tool_agent"
console.log(decision.reasoning);  // Detailed signal & score breakdown
```

---

## How It Decides

Every call to `route()` runs a four-stage local pipeline:

1. **Signal Extraction (`src/rules.ts`, `src/tokens.ts`, `src/tool-intent.ts`)**
   - Extracts 15 bounded features (`tokenCount`, `codePresence`, `reasoningMarkers`, `technicalTerms`, `creativeMarkers`, `simpleIndicators`, `multiStepPatterns`, `questionComplexity`, `imperativeVerbs`, `constraintCount`, `outputFormat`, `referenceComplexity`, `negationComplexity`, `domainSpecificity`, `agenticTask`).
   - Assigns a capability tier (`SIMPLE`, `MEDIUM`, `COMPLEX`, `REASONING`) and task shape (`chat`, `extraction`, `code_edit`, `code_agent`, `tool_agent`, `tool_agent_parallel`, `debug`, `reasoning`, `reasoning_mcq`, `reasoning_math`, `long_context`, `vision`).

2. **Hard Eligibility Filtering (`src/selector.ts`, `src/model-capabilities.ts`)**
   - Removes any candidate that cannot physically serve the request:
     - Missing tool-calling support (`requiresTools`)
     - Missing vision support (`hasVision`)
     - Insufficient context window or `maxOutputTokens`
     - Incompatible structured output (`requiresStructuredOutput`)
     - Host-reported outages (`unavailableModels`)

3. **Multi-Factor Ranking (`src/portfolio.ts`)**
   - Ranks surviving candidates across six bounded factors weighted by the active profile:
     - `quality` (task-specific affinity)
     - `capability` (contract preservation)
     - `cost` (estimated token cost)
     - `speed` (latency & throughput priors)
     - `reliability` (error-rate priors)
     - `legacy` (curated tier-chain order prior)
   - Enforces `affinityFloorGap` so a weak model cannot win on price alone.

4. **Ordered Fallback Chain**
   - All surviving candidates remain in `decision.candidates` in rank order so host applications can retry sequentially on upstream timeouts or `5xx` errors without mid-turn model drift.

---

## Tiers & Profiles

SmartRoute crosses **4 capability tiers** (`SIMPLE`, `MEDIUM`, `COMPLEX`, `REASONING`) with **4 routing profiles**:

| Profile | Behavior |
|---|---|
| `eco` | Minimizes cost across capable candidates (prefers free/low-cost rungs first). |
| `auto` | Default balanced profile optimizing task quality, capability, cost, speed, and reliability. |
| `premium` | Prioritizes quality and reliability for high-stakes tasks. |
| `agentic` | Automatically activated when tools are required; prefers models tuned for multi-step execution. |

---

## Catalog, Telemetry & Cost Helpers

### Normalizing a Dynamic Catalog
SmartRoute never performs I/O. Hosts fetch their model catalog and pass it to `parseModelCatalog()` and `toRoutingCatalog()`:

```ts
import { parseModelCatalog, toRoutingCatalog, route, DEFAULT_ROUTING_CONFIG } from "smartroute";

const raw = await fetch("https://your-gateway.example/api/v1/models").then((r) => r.json());
const catalog = parseModelCatalog(raw); // grouped into .chat, .image, .video, .music
const { modelPricing, modelCapabilities } = toRoutingCatalog(catalog);

const decision = route("Explain Raft consensus.", undefined, 1024, {
  config: DEFAULT_ROUTING_CONFIG,
  modelPricing,
  modelCapabilities,
});
```

### Injecting Live Performance & Outage Data
- Pass `options.modelPerformance` to override the built-in weak priors (`LIVE_MODEL_PROFILES`) with live latency/throughput/error metrics.
- Pass `options.unavailableModels` as an operational kill-switch when a host observes `400`/`404`/`410`/`5xx` failures for specific model IDs.

### Recosting After Fallback
Use `calculateModelCost()` to compute cost, baseline cost, and savings for any model (with optional host margin/floor adjustments):

```ts
import { calculateModelCost } from "smartroute";

const { costEstimate, baselineCost, savings } = calculateModelCost(
  "openai/gpt-5.6-luna",
  modelPricing,
  1200,
  512,
  "auto",
  { marginPercent: 5, minChargeUsd: 0.001 }, // optional
);
```

---

## Production Reliability Features

### 1. Agentic Spiral Detection (`detectAgentSpiral`)
Automatically detects when an agent session is stuck in a loop (`err_streak`, `same_file_thrash`, `repetition`, `ping_pong`, `no_progress`) and escalates `SIMPLE`/`MEDIUM` turns to `COMPLEX`:

```ts
const decision = route("Fix the failing auth tests", undefined, 1024, {
  config: DEFAULT_ROUTING_CONFIG,
  modelPricing,
  spiralHistory: [
    { role: "tool", isError: true },
    { role: "tool", isError: true },
    { role: "tool", isError: true },
  ],
});
// decision.spiralDetected === true, decision.spiralReasons === ["err_streak"]
```

### 2. In-Memory Circuit Breaker (`CircuitBreaker`)
Tracks per-model failures (`429`/`5xx`/timeouts) with exponential cooldown backoff and `HALF_OPEN` probing:

```ts
import { CircuitBreaker, route, DEFAULT_ROUTING_CONFIG } from "smartroute";

const breaker = new CircuitBreaker({ failureThreshold: 3, baseCooldownMs: 30_000 });
breaker.recordFailure("openai/gpt-5.6-luna");

const decision = route("Summarize this diff", undefined, 512, {
  config: DEFAULT_ROUTING_CONFIG,
  modelPricing,
  circuitBreaker: breaker, // OPEN models are automatically excluded
});
```

### 3. Refusal & Contract Violation Escalation (`shouldEscalateResponse`)
Detects silent HTTP 200 failures (empty output, malformed JSON, or missing tool calls) and returns the next fallback model from `decision.candidates`:

```ts
import { shouldEscalateResponse } from "smartroute";

const check = shouldEscalateResponse(
  { text: "not valid json" },
  decision,
  { requiresStructuredOutput: true },
);
if (check.escalate && check.nextModel) {
  // Retry with check.nextModel
}
```

### 4. Dry-Run CLI Inspector (`smartroute`)
Inspect routing decisions directly from the terminal:

```bash
node bin/smartroute.mjs "Cancel order B-42 and book the 9am flight" --tools --requires-tools
node bin/smartroute.mjs "Prove sqrt(2) is irrational" --profile eco --json
```

---

## Repository Layout

| Path | Purpose |
|---|---|
| `src/index.ts` | Public API exports (`route`, strategies, catalog, selector, config, types) |
| `src/portfolio.ts` | Default `PortfolioStrategy` (task classification + multi-factor ranking) |
| `src/strategy.ts` | Strategy registry, `RulesStrategy`, and `applyUnavailableModels` |
| `src/rules.ts` | 15-dimension deterministic feature scorer |
| `src/selector.ts` | Hard eligibility filters, fallback chains, and `calculateModelCost` |
| `src/spiral.ts` | Agentic spiral detection (`detectAgentSpiral`) |
| `src/circuit-breaker.ts` | In-memory model `CircuitBreaker` with exponential backoff |
| `src/refusal.ts` | Response refusal & contract violation escalation (`shouldEscalateResponse`) |
| `src/cli.ts` | Dry-run CLI decision inspector (`smartroute`) |
| `src/catalog.ts` | `parseModelCatalog` and `toRoutingCatalog` |
| `src/config.ts` | `DEFAULT_ROUTING_CONFIG` (weights, scoring thresholds, tier chains) |
| `src/model-capabilities.ts` | Built-in `DEFAULT_MODEL_CAPABILITIES` snapshot |
| `src/model-profiles.ts` | `LIVE_MODEL_PROFILES` & `HISTORICAL_MODEL_PROFILES` priors |
| `src/decisions.snapshot.json` | Frozen 88-request regression snapshot |
