# SmartRoute gateway

Run an OpenAI-compatible Chat Completions endpoint on your own machine, or import the Node server into an app. The gateway and router have zero runtime npm dependencies. Node.js 20.19+ is required. Only the separate SQL replay requires Python.

## Start with a real provider

From the repository root, choose **one** command.

| Command | Destination |
|---|---|
| `node bin/smartroute.mjs serve --gemini` | Google Gemini using GEMINI_API_KEY from your environment. Inference can incur charges. |
| `node bin/smartroute.mjs serve --local llama3.2` | A model already served on 127.0.0.1:11434/v1. Substitute your installed model name. |
| `node bin/smartroute.mjs serve --config examples/providers.json` | The [example target list](examples/providers.json) with a loopback endpoint and Gemini. Requires GEMINI_API_KEY. Auto routing can send prompts to either. |
| `node bin/smartroute.mjs serve` | In-process simulator unless SMARTROUTE_CONFIG or SMARTROUTE_LIVE=1 is set. Only for offline testing. |

For the Gemini and localhost protocols, see [Google's API guide](https://ai.google.dev/gemini-api/docs/openai) and [Ollama's compatibility guide](https://docs.ollama.com/api/openai-compatibility). SmartRoute does not download or start model weights. The local shortcut assumes a 4,096-token context, 1,024 output tokens and streaming text. Supply an explicit configuration for other capabilities.

Leave the default listener on 127.0.0.1:8787. PORT and SMARTROUTE_HOST override it. Without a configured client list the listener is unauthenticated. Browser Origin requests are rejected. This is a server-to-server interface. Keep provider keys on the gateway. Never give a provider key to an SDK pointed at a different endpoint.

## Call from an existing app

Set the base URL to `http://127.0.0.1:8787/v1` and use model `auto`. Disable SDK retries if you want the gateway to own the attempt limit. In another shell, try one of these.

```sh
# No SDK needed. This request classifies locally and makes no provider call.
curl -s http://127.0.0.1:8787/v1/route -H 'Content-Type: application/json' \
  -d '{"model":"auto","messages":[{"role":"user","content":"Explain a binary search tree."}]}'

# These send real requests when connected to a provider.
npm ci
node examples/chat.mjs
uv run examples/chat.py
```

The [JavaScript](examples/chat.mjs) and [Python](examples/chat.py) examples read SMARTROUTE_CLIENT_KEY and SMARTROUTE_MODEL, with defaults for local testing. With configured clients add `Authorization: Bearer <client-key>` to every HTTP request.

### Choose a model

| model | Behavior |
|---|---|
| auto | Rank eligible targets. Prefer a target whose preferFor list matches the classified task. |
| eco | Sort by estimated request cost, including the requested output limit. |
| local | Limit both primary and fallback to endpoints on literal 127.0.0.1 or [::1]. |
| Exact target ID | Pin to one configured target. No cross-target retry. |

`X-SmartRoute-Scope: local` also restricts any model choice, including eco. A pinned remote ID with local scope cannot dispatch. Redirects are disabled. Scope controls the gateway's immediate destination. A loopback proxy could itself relay requests remotely, so only use a trusted local server for private work.

`X-SmartRoute-Max-USD` is a per-attempt estimated ceiling based on estimated prompt tokens and requested output tokens. Use the account ledger below for cumulative limits. The preview returns the ordered chain, estimates, classification, strategy and rejection reasons. A preview can become stale if another request spends funds or opens a circuit.

## Give an agent a budget

Copy the example config outside the repository. Add a top-level clients list alongside targets. Set each keyEnv to the **name** of an environment variable containing a different random client token. Do not store token values in JSON.

```json
{
  "clients": [
    {"keyEnv":"ASSISTANT_TOKEN","allow":["desktop","flash"],"budgetMicros":50000,"cacheSeconds":30},
    {"keyEnv":"PRIVATE_TOKEN","allow":["desktop"],"budgetMicros":0}
  ]
}
```

The first client has a $0.05 process-lifetime allocation. The second can only use the zero-price endpoint. Model discovery and receipts are filtered by client. Provider health is shared. The Prometheus endpoint contains process-wide aggregate counters and timings.

1. The gateway reserves estimated microdollars synchronously before dispatch, using serialized request bytes plus 32 as a conservative token proxy and the output limit. Prices are USD per million tokens. A retry requires a new reservation.
2. On completion, provider prompt and completion tokens determine the charge rounded up to a microdollar. Without usable counts, including ambiguous disconnects and some HTTP errors, the ledger keeps the full reservation. Request stream_options.include_usage for providers that support it.
3. GET /v1/budget returns spent, reserved, remaining, attempts, missing usage and overruns. Budget exhaustion returns HTTP 429 with client_budget. Turn off SDK retries for this case.

With budgetMicros each process has an independent in-memory allocation. [Configure a shared ledger](FLEET.md) for persistent balances and outcome histories. Receipts, cache entries and breakers remain process-local. Estimates can be wrong, hidden reasoning may be billed separately, and an overrun cannot undo charges. This is a local admission control mechanism, not a billing service.

## Inspect a failure or an unexpected bill

Save the `x-trace-id` response header. GET /v1/receipts/&lt;trace-id&gt; with the same configured client credential returns the last completed request's routing strategy, rejections, model attempts, outcomes and spend. Each client retains its latest 100 receipts. Receipts omit prompt and response bodies. Completed streams can be inspected after the connection closes. A served cache hit has zero charged attempts even though its original response may contain usage metadata.

GET /v1/models lists aliases. GET /metrics exposes counters and latency buckets. SMARTROUTE_TRACE=1 emits attempt metadata in OTLP-style JSON on stdout. The optional training policy uses SMARTROUTE_TRAINING and X-Task-Kind. Explicit task preferences and eco mode take precedence.

## Collapse duplicate work

The server must set cacheSeconds to 1–600 on a client. The caller must also send `X-SmartRoute-Cache: use` and `temperature: 0`. This is exact matching across payload, route order, model alias, task hint and request constraints. Each client has an isolated cache. Concurrent duplicates share one in-flight result. Subsequent hits avoid another charge. Use `bypass` or omit the header to avoid reuse.

Responses remain in memory until expiry or eviction. The cache holds up to 64 successful responses of at most 64 KiB each and tracks up to 128 simultaneous leaders per client. It excludes streams, tool calls, application checks, refusals and failed attempts. Followers receive an error if their leader fails. Do not enable for sensitive, time-dependent or user-specific work across users sharing one credential.

Try [ten concurrent requests](examples/shared.mjs) with GEMINI_API_KEY set via `node examples/shared.mjs`. This starts a temporary server, uses a 1,000-microdollar estimated budget and checks that the ten identical requests produce one provider attempt. It is a paid example.

## Validate answers before returning them

Import the Node entry point to use a read-only application check.

```js
import { createGateway } from "smartroute/gateway";
import { readFileSync } from "node:fs";

const config = JSON.parse(readFileSync("examples/providers.json", "utf8"));
const allowed = new Set(["AB-102", "AB-105"]);
createGateway({
  ...config,
  requiredCheck: "knownOrder",
  checks: {
    knownOrder({ message }) {
      try {
        return allowed.has(JSON.parse(message.content).orderId) ? "accept" : "retry";
      } catch {
        return "retry";
      }
    }
  }
}).listen(8787, "127.0.0.1");
```

A check receives model, messages, candidate message and AbortSignal. It returns accept, retry or stop. Async checks should observe the signal. Exceptions and unknown verdicts withhold the candidate. A server-required check cannot be overridden by a caller. Optional checks can be selected with X-SmartRoute-Check. The verifier must be safe to repeat. Keep writes and tool execution outside the retry loop. Provider refusals are terminal and surfaced separately from successful answers.

## Protocol boundaries

- POST /v1/chat/completions accepts text messages, n=1, max_tokens or max_completion_tokens, temperature, top_p and stop. Default output is 128 tokens. Body limit is 16 KiB. Unknown top-level fields are rejected. The Responses API, images, audio and embeddings are outside this release.
- Streams carry text SSE. Before the first content arrives a failed upstream can be replaced. Afterward the client receives a stream_interrupted error on an incomplete answer. SmartRoute never appends a different model's continuation. Do not combine streaming with tools, JSON mode or checks.
- Non-streaming JSON object mode verifies an object parses. Function tools support auto, required, none and named choices. SmartRoute checks function names, call IDs, JSON argument objects and required keys. It does not implement full JSON Schema validation or run the tools. Validate types and permissions in your host. For a real tool round trip run `node tests/live-sdk.mjs` with GEMINI_API_KEY set.
- The gateway tries at most two distinct targets. The CLI deadline is 30 seconds, or 120 seconds in local shortcut mode. With a fallback available, the first attempt initially gets 60% of the deadline. A committed stream can use the remaining time. HTTP 429 and 5xx can trigger fallback within the deadline. Circuits and recovery leases are per process.

## Deployment checks and shutdown

- GET /healthz is a public liveness check. GET /readyz uses normal client authentication and checks that client's budget store. It returns 503 during ledger outages. Neither probe calls a model or guarantees available funds.
- SMARTROUTE_MAX_CONCURRENT (library option maxConcurrent) defaults to 64 concurrent POST handlers per process including streams and settlement. Excess requests receive 503 overloaded and Retry-After of one second before dispatch. Monitor smartroute_in_flight, smartroute_concurrency_limit and smartroute_overloaded_total on /metrics. Size the limit for your provider quotas. Apply edge connection limits and per-tenant rate limits separately.
- On SIGTERM or SIGINT the gateway CLI stops listening and waits for admitted work, including settlement. It forces exit after the configured request deadline plus ten seconds. Allow more than 40 seconds for standard mode or 130 for the local shortcuts. Embedded users can await server.drain(). Stop gateways before the coordinator.
- Use TLS termination and authentication before exposing any listener. Restrict the coordinator to trusted gateways. Keep client secrets out of probe logs. A hard kill can leave a reservation held. See [recovery limitations](FLEET.md#share-a-budget).

## Choose a model before the first request

Add this optional field alongside targets in the gateway config. List every target once in increasing order of capability for your workload. The numbers below illustrate a deployment assumption. Measure your retry rate before enabling cost-based decisions.

```json
{
  "adaptive": {
    "order": ["small", "medium", "strong"],
    "mode": "shadow",
    "retryRate": 0.25,
    "maxRetryInputTokens": 2048
  }
}
```

Preview POST /v1/route with auto. Inspect profile and adaptive in the decision or completed receipt. Shadow keeps the current route. Set mode to active to apply the suggestion. Without adaptive, existing portfolio ordering stays in effect. Pinned models, eco, explicit task preferences and training policies keep priority. Allowed models, endpoint locality, capabilities, health, context and budget constrain the candidates first.

The difficulty profile starts simple work at the lowest configured level, medium work at the middle (lower middle for even counts), and complex or reasoning work at the highest. If the preferred level is unavailable, the gateway looks upward, then uses the strongest eligible model. Active scoped feedback can promote a stronger option. A retry can only go to the strongest eligible option. Starting there means one attempt even during a provider outage. This tradeoff avoids quality downgrades and can reduce availability.

With a retry rate, the router compares first-attempt cost plus retry probability times the full second cost to going directly to the stronger model. Estimates use the input token estimate and requested output cap. They assume no KV cache sharing. Without a rate the preview reports the break-even probability when defined. The optional input limit skips the first attempt if a retry would resend more than that many estimated tokens. Neither control truncates the conversation. The HTTP body limit remains 16 KiB. These controls apply to adaptive decisions only.

For a local, similarity-weighted predictor trained from verified model pairs, see the [semantic routing experiment](experiments/semantic/README.md).
