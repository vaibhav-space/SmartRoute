# SmartRoute

**Route OpenAI SDK requests between local and hosted models. Check answers, share duplicate calls and track what each client spends.**

[Gateway guide](GATEWAY.md) · [JavaScript](examples/chat.mjs) · [Python](examples/chat.py) · [Model configuration](examples/providers.json) · [Source and license](#license-and-scope)

## Watch two gateways learn from the same results

Run `npm ci && npm run fleet` from a checkout with Node 22.13+. Two MCP clients share one budget across two gateways. Replay 30 recorded Gemini answers, grade each one and see which model a second gateway would choose for math. No API key required. [Run it with your own models](FLEET.md).

## Start in your terminal

Use Node 20.19+ from a checkout. The CLI and library ship compiled with zero runtime npm dependencies.

```sh
# Pick one. The local command expects an existing local model server.
node bin/smartroute.mjs serve --local llama3.2
node bin/smartroute.mjs serve --gemini  # uses GEMINI_API_KEY, may incur charges
```

Point your OpenAI client at `http://127.0.0.1:8787/v1`. Use model `auto`, `eco`, `local` or a specific target ID. Preview a routing decision before paying for inference.

```sh
curl -s http://127.0.0.1:8787/v1/route -H 'Content-Type: application/json' \
  -d '{"model":"auto","messages":[{"role":"user","content":"Review this diff."}]}'
```

| When you need to… | Use |
|---|---|
| Keep a prompt on a loopback endpoint through failover | `X-SmartRoute-Scope: local` |
| Spend less on concurrent duplicate requests | [Opt-in per-client request sharing](examples/shared.mjs) |
| Find out why an agent retried or spent money | [Client budgets and request receipts](GATEWAY.md#give-an-agent-a-budget) |
| Check IDs or business rules before accepting output | [Application-defined checks](examples/checked.mjs) |
| Handle partial answers and tool calls | [Streaming and tool contracts](GATEWAY.md#protocol-boundaries) |

The gateway defaults to a loopback listener. Configure client credentials before sharing it. See [how to run multiple providers](GATEWAY.md). The core selector also works without an HTTP server.

## A real routing experiment

**Two Gemini models got 15 of 18 SQL questions right. They missed different questions.**

SmartRoute tried the cheaper model first, checked the returned rows, and paid for a second answer twice. It recovered one failure, abstained once, and let one wrong answer through. You can inspect every query and rerun the checks locally.

[Watch the 30-second walkthrough](showcase/smartroute.mp4) · [Download the interactive replay](https://raw.githubusercontent.com/vaibhav-space/SmartRoute/main/reports/sql.html) · [Read the methodology](SQL_REPLAY.md)

![SmartRoute compares actual Gemini SQL on question 12, including a failed check and a successful retry](reports/sql-preview.png)

| Policy | Correct | Wrong | Abstained | Estimated spend | Median provider time |
|---|---:|---:|---:|---:|---:|
| Gemini 3.1 Flash-Lite | 15 | 3 | 0 | $0.001817 | 2.04 s |
| Gemini 3.5 Flash-Lite | 15 | 3 | 0 | $0.003683 | 1.69 s |
| **SmartRoute verified cascade** | **16** | **1** | **1** | **$0.002251** | **2.29 s** |

On this small replay the cascade spent **39% less than always using 3.5 Flash-Lite** and took longer. Always using 3.1 was cheaper. Estimates include rejected answers. The test used 36 real Gemini responses, 18 questions and 106 file changes from this repository. [Question 14](SQL_REPLAY.md#three-decisions-worth-inspecting) explains how two empty results fooled the verifier.

## Replay in one command

With Node 20.19+ and Python 3.11+ installed, run this from a checkout. The compiled CLI is included.

```sh
node bin/smartroute.mjs sql
```

Open `sql-report.html` and use the arrow keys. The replay runs offline without a key, database server or npm install. To try one paid call chain with GEMINI_API_KEY set, run `node bin/smartroute.mjs sql-live 12`.

## Inside the router

The dependency-free TypeScript core picks eligible candidates locally. The optional [verified cascade](src/cascade.ts) takes a host-defined check, reserves a maximum estimated cost before each request, counts rejected attempts, and stops on terminal outcomes. The SQL example uses a Python reference implementation to verify results. This approach works when you have an independent check for the output.

```ts
import { runCascade } from "smartroute";

// The host supplies invoke, verify and an upper cost estimate for each model.
const result = await runCascade({
  candidates: decision.candidates,
  maxAttempts: 2,
  budgetMicros: 2_000,
  reserveMicros,
  invoke,
  verify,
});
if (result.ok) console.log(result.value);
else console.log(result.reason, result.steps);
```

[Live implementation](lab/sql/live.mjs) · [Recorded responses](fixtures/sql/responses.jsonl) · [Tests](tests/sql.mjs) · [Package origin](#license-and-scope)

## Support workflow and failover demo

The support demo uses recorded Gemini responses and a local failure simulator. The full check also runs the Python SQL tests.

```sh
npm ci
npm run check
npm run demo
```

Open [the standalone report](reports/gemini.html) locally. Change the training quality floor and filter for disagreements. Inspect **SR-009** to see two plausible but incorrect discount calculations. The terminal demo also runs an order-tracking lookup through a simulated rate limit and a total outage.

![Recorded answers and the decisions made by four policies](reports/preview.png)

## Support pilot results

Three Gemini models returned 81 answers for 30 synthetic support requests. Rate limits left 21 tasks with all three answers. We used 11 for training and 10 for evaluation. Here is the [three-model comparison](reports/gemini.md).

| Policy | Correct | Estimated USD per success | p95 observed response time |
|---|---:|---:|---:|
| Always 3.1 Flash-Lite | 6/10 | $0.0000921 | 3,328 ms |
| Always 3 Flash Preview | 9/10 | $0.0000934 | 1,191 ms |
| Portfolio | 8/10 | $0.0000769 | 2,483 ms |
| Adaptive | 8/10 | $0.0000659 | 2,781 ms |

Adaptive spent less per success but missed two cases the premium baseline answered correctly and recovered one it missed. In the [separate two-model comparison](reports/paired.md), both Flash-Lite models answered all 30 tasks. Adaptive and the higher-priced baseline each passed 12/15 held-out tasks. **These are exploratory results.** The five prompt templates recur with different values. The sample cannot establish quality equivalence or general savings.

[Methodology](EVALUATION.md) · [Recorded responses](fixtures/gemini.jsonl) · [Fault test](reports/load.json) · [Engineering roadmap](ENGINEERING_PLAN.md)

## Try a different policy

```sh
node bin/smartroute.mjs replay fixtures/gemini.jsonl report 0.6
node bin/smartroute.mjs replay simulation simulated
npm run load
```

Replay writes self-contained HTML, Markdown and JSON. The simulation generates 200 synthetic tasks with explicitly simulated outcomes. It tests the pipeline. Keep those numbers separate from live measurements.

## Try the gateway

```sh
SMARTROUTE_FAULT=429 SMARTROUTE_TRACE=1 npm run serve
# In another terminal
curl -s http://127.0.0.1:8787/v1/chat/completions -H 'Content-Type: application/json' \
  -d '{"model":"auto","messages":[{"role":"user","content":"Hello"}]}'
curl -s http://127.0.0.1:8787/metrics
```

Use a fresh server for each fault mode. Options are `none`, `invalid`, `429`, `timeout`, `refusal` and `outage`. Faults target the first attempt of every request except outage, which affects both attempts. Under repeated faults every model can eventually open its circuit.

See [the gateway guide](GATEWAY.md) for real endpoints, streaming, function tools, client credentials, per-client budgets and the optional training policy. The default mock mode remains available for offline failure testing.

A mock container can be built with `docker build -t smartroute .` and run with `docker run --rm -p 127.0.0.1:8787:8787 smartroute`.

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

---

## Development & Verification

```bash
npm run typecheck   # tsc --noEmit
npm test            # Vitest unit and generated tests
npm run build       # tsup -> dist/
npm run check       # typecheck + tests + build + HTTP integration checks
```

Snapshot updates (when intentionally changing routing behavior):

```bash
UPDATE_DECISION_SNAPSHOT=1 npm test
```

Catalog/profile maintenance scripts (network required):

```bash
SMARTROUTE_CATALOG_URL=… npm run sync:capabilities
SMARTROUTE_API_KEY=… SMARTROUTE_BASE_URL=… SMARTROUTE_CATALOG_URL=… npm run probe:profiles
```

---

## License and scope

SmartRoute is maintained by [Vaibhav](https://github.com/vaibhav-space/SmartRoute) under the [MIT License](LICENSE). It implements a deterministic classifier, token estimator, portfolio router and catalog, plus strict eligibility diagnostics, policy replay, an evaluation dataset and viewer, a multi-provider gateway, and application-level verification.
