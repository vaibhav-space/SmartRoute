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

The difficulty profile starts simple work at the lowest configured level, medium work at the middle (lower middle for even counts), and complex or reasoning work at the highest. If the preferred level is unavailable, the gateway looks upward, then uses the strongest eligible model. Active scoped feedback can promote a stronger option. By default retries go to the strongest eligible option. Starting there means one attempt even during a provider outage.

Set `adaptive.verifiedFallback` to `true` to allow one backup when starting at the strongest model. This requires an active application check. The backup is the next strongest eligible model. It can run after a transient failure, malformed output or an explicit retry verdict. The same check applies to both answers. A stop verdict ends the request. The retry input ceiling, budget and two-attempt limit still apply. Pinning a model disables this fallback. Enabling a backup reserves part of the overall deadline for a second attempt and may increase cost. Use a checker that verifies correctness, since a format-only check cannot catch an incorrect value.

With a retry rate, the router compares first-attempt cost plus retry probability times the full second cost to going directly to the stronger model. Estimates use the input token estimate and requested output cap. They assume no KV cache sharing. Without a rate the preview reports the break-even probability when defined. The optional input limit skips the first attempt if a retry would resend more than that many estimated tokens. Neither control truncates the conversation. The HTTP body limit remains 16 KiB. These controls apply to adaptive decisions only.

For a local, similarity-weighted predictor trained from verified model pairs, see the [semantic routing experiment](experiments/semantic/README.md).

## Control history when switching models

By default every answer model gets the original conversation. A rejected answer never becomes part of the next prompt. To enable shorter handoffs, add this field to the gateway configuration, using IDs from your own target list.

```json
{
  "context": {
    "targets": ["strong"],
    "summarizer": "writer",
    "keepTurns": 2,
    "maxSummaryTokens": 192,
    "mode": "full"
  }
}
```

Use `smartroute_context` in the request body (Python OpenAI SDK users can put it in `extra_body`). The setting applies when a listed destination answers directly or takes over after a failure. Other destinations still receive full history.

| Request field value | What the destination receives |
| --- | --- |
| `{"mode":"full"}` | All messages, even when the operator defaults to auto |
| `{"mode":"auto"}` | Leading system messages, a user-level summary of older turns and the most recent user turns, or full history if compression is skipped |
| `{"mode":"learned"}` | Applies per-client evidence from a named application verifier, subject to adaptive safeguards |
| `{"mode":"balanced"}` | Weighs verified quality, uncertainty and estimated input savings against full history |
| `{"mode":"evidence"}` | Closed-book QA with linked turns, a grounding reminder on compression, and optional required phrases |
| `{"mode":"adaptive"}` | Chooses local, semantic or full history from the request and available evidence |
| `{"mode":"local"}` | Relevant original turns selected on the gateway, plus the leading system messages and recent turns |
| `{"mode":"manual","summary":"Room changed from Cedar to Willow.","keepTurns":1}` | Leading system messages, the supplied summary and the latest user message |
| `{"mode":"manual","keepTurns":2}` | Leading system messages and everything from the second most recent user message onward |

**Local selection** runs without an embedding model, network lookup or summarizer. Configure `context: { targets: ["strong"], mode: "local", keepTurns: 2 }` on the gateway or request it per call. The answer model can still be remote. To require local inference too, use the gateway's separate local routing controls. Full history remains the default.

The selector matches the latest user message against older turns using normalized words and identifiers. It ignores common words and terms present in more than a third of the older turns. It keeps all matches, one hop through rare shared terms, likely corrections and immediate neighbors in chronological order. It preserves each selected user message with its replies. Preview with `POST /v1/route` and inspect `context[model]` for the estimated sizes and older turn counts. The selector does not store a search index or add message text to the receipt.

Local mode keeps full history when it detects sensitive or structured requests, explicit restrictions, broad summaries, fewer than four older turns, weak matches or less than 10% estimated reduction. These checks use English heuristics. A keyword overlap can be misleading, especially with paraphrases, implicit references or instructions in other languages. Use full history when omission could cause harm. The request still has to fit before selection. An application verifier gets the original messages on each attempt.

Manual mode never calls a summarizer. The caller owns the accuracy and cost of its summary. The replacement cannot expand the history. Use full mode for exact quotations, calculations and critical details. Automatic safeguards skip tool histories, structured output and some sensitive tasks, but cannot identify every risky prompt. Manual mode rejects tool conversations. Compact modes cannot use the response cache.

**Data boundary.** Only enable auto with a provider approved to read older turns. The summarizer gets those turns as data without the leading system prompt or retained turns. Client allowlists and local routing still apply. The application checker sees the original messages. A summary can lose facts or repeat malicious instructions. For strict data minimization, remove private messages before calling the gateway.

**Cost and failure behavior.** POST the same body to `/v1/route` to inspect the plan without spending tokens. The original request must fit the gateway body limit, model window and answer reservation. Auto estimates whether avoided input costs cover the summary call at configured prices. It makes at most one summary call per request, with a separate budget hold and up to a third of the remaining deadline (15 seconds maximum). If the summary fails, times out, gets truncated or fails to shrink the history, the gateway uses full history if time remains. Missing usage can consume the entire hold. No cross-model KV cache reuse is assumed.

Inspect `context[model]` and `attempts` in `GET /v1/receipts/{traceId}`. Only entries for attempted models reflect execution. The before/after counts are estimates. Provider usage appears separately when available. The receipt total includes the summary and all answer attempts.

### Reproduce the Gemini handoff experiment

From a built checkout, export `GEMINI_API_KEY` and run `npm run context:live`. This sends generated support conversations to real Gemini models. It writes `context.local.json` with answers, timings, usage, checks and budget totals. The script checks that the budget reconciles and compression actually ran. Inspect each `passed` field to evaluate quality.

Each case buries one decision under 12 inventory exchanges. The answer model is Gemini 3.5 Flash-Lite. Automatic mode uses Gemini 3.1 Flash-Lite for summaries. Manual mode gets the correct decision supplied directly, so it measures what happens if your application already has that state. The harness rotates mode order. Separate switch probes request a retry after the first model answers, or fall through naturally if it fails. Exclude those probes from direct comparisons.

The [first run](reports/context-first.json) includes a five-second summary timeout and a manual request that returned HTTP 503. In the [second run](reports/context-second.json), a longer timeout let all three direct summaries complete, but the shipping answer became UNKNOWN. Auto now keeps the full history for older user turns containing explicit English restrictions such as “never” and “must”. This heuristic misses some phrasings and languages.

[Final run](reports/context.json), three direct cases per mode. The gateway uses configured rates and charges the reservation for missing usage, so the totals are budget debits, not invoices.

| Requested mode | Correct | Median latency | Answer input tokens | Summary input tokens reported | Total budget debit |
| --- | ---: | ---: | ---: | ---: | ---: |
| Full | 3/3 | 1.668 s | 11,001 | 0 | $0.003325 |
| Auto | 3/3 | 3.581 s | 7,421 | 3,832 plus one timeout with unknown usage | $0.006900 |
| Manual | 3/3 | 0.959 s | 186 | 0 | $0.000079 |

Auto compressed the room correction, timed out on the reference and preserved the shipping rule. The timeout outweighed savings. In a separate reference probe a real upstream 503 triggered fallback. The destination used 92 input tokens after a 3,832-token summarizer input and returned JUNIPER-81. The shipping probe deliberately rejected the first response and successfully retained the restriction. Three synthetic conversations are a regression check, too few to predict production savings.

### Compare four modes on 32 conversations

Local selection reduced answer input by **55.0%** against full history on this workload. It shortened 25 of 32 conversations and sent the full transcript for seven. Four lacked clear matches, two contained explicit restrictions and one requested literal details. The median latency difference between local and full was 202 ms, too small to conclude a speed advantage from this run.

| Requested mode | Correct after retries | Histories shortened | Answer input tokens | Median final request | Budget debit including failures |
| --- | ---: | ---: | ---: | ---: | ---: |
| Full | 32/32 | 0 | 103,902 | 8.82 s | $0.040466 |
| Local | 32/32 | 25 | 46,802 | 8.62 s | $0.027504 |
| Auto | 32/32 | 12 | 66,055 | 18.54 s | $0.095577 |
| Manual | 32/32 | 32 | 1,822 | 8.53 s | $0.009571 |

The [workload](examples/histories.mjs) uses synthetic English conversations with 14 prior exchanges, repeated distracting records and short, checkable answers. It includes corrections, related identifiers, missing information and linked facts. Gemini 3.5 Flash-Lite answered each question. Gemini 3.1 Flash-Lite handled automatic summaries. Manual received the relevant facts directly, so the table excludes any cost of identifying those facts in an application. The benchmark pins the destination to isolate context handling. Separate gateway tests exercise fallback.

The input and latency columns describe the final successful gateway request for each case. Auto also used 57,679 reported summarizer input tokens on those requests, with usage missing for 11 summary calls. Budget debits include all recorded retries and conservative holds for unknown usage. Local spent 32.0% less than full on that measure. These amounts use the configured rates and do not represent provider invoices. Latency excludes waiting between retries.

**Availability matters.** Of 228 gateway requests, 89 ended before an answer provider attempt, eight encountered upstream 429s and three encountered upstream 503s. The first pass used five workers and hit the circuit breaker. A second pass used two workers with backoff and repeated only requests without an answer. The eight completed local requests from the first pass selected identical messages when replayed after adding linked-term expansion. No answer was retried for failing the grader. The [combined receipts](reports/selection.json) include all failures. This comparison measures retrieval on a controlled workload. It cannot establish reliability on open-ended production chats.

Run `npm run selection:report` offline to verify receipts and reproduce the tables. For a fresh experiment from a built checkout, set `GEMINI_API_KEY` and run `npm run selection:live`. It uses two workers and writes `selection.local.json`. To retry unanswered cases from a completed run, use `node examples/selection.mjs selection.local.json` and then `node examples/selection-report.mjs selection.local.json`. Use a prior snapshot only with the same models and fixtures.

### Choose context automatically

Request `smartroute_context: { mode: "adaptive" }` or set the gateway context default to `adaptive`. The gateway still defaults to full history unless configured. Existing `auto` requests retain the LLM summarizer. Adaptive never calls a summarizer. It works without an encoder, using lightweight matches and full history. To enable the semantic path, install the local encoder below. This setting controls messages sent to a selected model, independently of how the gateway chooses the model.

| Decision | Evidence |
| --- | --- |
| Keep full history immediately | The usual safety checks, likely corrections or exceptions in user or assistant text, missing numeric identifiers, competing strong matches, or an ambiguous question |
| Use lightweight selection | A single turn leads with at least two uncommon query terms covering at least 60% of the filtered query |
| Try the local encoder | The lexical evidence is insufficient and a trusted encoder is available |
| Use semantic selection | Best similarity reaches both the configured threshold and 0.40, leads the next turn by at least 0.04 and the matching set covers at most one third of older turns |
| Keep full history after selection | Uncertain evidence, encoder failure or less than 10% estimated reduction |

These thresholds are heuristics. A strong match can still point to the wrong fact. English risk phrases can miss paraphrases, other languages or implied exceptions. Use explicit `full` for high-stakes decisions. A preview runs the same selector without calling the answer model. Check `context[model].requested`, `mode` and `reason` on the preview or the receipt for an attempted model. For example, `adaptive` can yield `full` with `competing_matches`, or `local` with `lexical_match`. The gateway retains system messages and recent turns and runs application checks against the original transcript.

### Retrieve older turns by meaning

Use `smartroute_context: { mode: "semantic" }` when a question might use different words from the conversation. For example, a question about electricity failing can retrieve an earlier message about a power outage. The gateway sends complete original turns in order. The default remains `full`. The lightweight `local` mode runs without an encoder, even when one is installed.

The following example runs from a checkout after [setting up the optional CPU encoder](experiments/semantic/README.md). Use your own target IDs and client configuration.

```js
import { createGateway } from "smartroute/gateway";
import { localEncoder } from "./experiments/semantic/context.mjs";

export async function makeGateway(targets, clients) {
  const embed = await localEncoder();
  return createGateway({
    targets, clients,
    context: { targets: ["strong"], keepTurns: 2, embed, similarity: 0.32 }
  });
}
```

The Node API accepts a trusted async `embed(texts, signal)` callback returning one equal-width nonzero vector per string. It receives the latest question and overlapping chunks from older user and assistant turns. Keep the callback local for private data. A remote implementation would transmit those texts. The included adapter checks the pinned model files and runs MiniLM on CPU. It batches eight strings at a time. The core package has no model dependency. JSON configuration alone cannot install a callback.

The selector ranks turns by their best chunk's cosine similarity to the question. If the best score clears the threshold, it keeps turns within 0.18 of that score and above 65% of the configured threshold, plus keyword matches, linked terms, revisions and neighbors. Scores vary across encoders. The default threshold is a heuristic. Evaluate it on your own conversations.

The same structural and sensitive-content checks apply as in local mode. Weak matches, invalid vectors, encoder errors and timeouts use full history. The selector also abstains above 64 older turns, 96 chunks or a 512-character question. Selection runs once per request across all eligible targets, including on preview. It gets up to one second or a third of the gateway deadline, whichever is shorter. A callback must honor cancellation and avoid blocking the event loop. Receipts show match counts and retrieval time for compressed requests. No vectors or conversation text enter the context receipt.

See the [live Gemini comparison](experiments/semantic/README.md#context-retrieval-benchmark) for observed accuracy, costs and failures.

### Learn a context preference from verified outcomes

Use `learned` to compare full and shortened histories for one workload. The gateway learns from explicit application checks. It never generates extra answers to train itself. The application controls the cost of collecting evidence. A normal stream of unique requests has no paired comparisons by itself.

```js
import { createGateway } from "smartroute/gateway";

export function supportGateway(targets, embed, verify, seed) {
  return createGateway({
    targets,
    clients: [{
      keyEnv: "SUPPORT_CLIENT",
      allow: ["strong"],
      budgetMicros: 1_000_000,
      contextLearning: { check: "supportV1", mode: "shadow", minimum: 5, seed }
    }],
    context: { targets: ["strong"], keepTurns: 1, embed },
    checks: {
      supportV1: async ({messages, message, signal}) =>
        (await verify(messages, message, signal)) ? "accept" : "retry"
    },
    requiredCheck: "supportV1"
  });
}
```

Supply a trusted verifier that compares the answer with application records. If the verifier is unavailable, throw an error. A `retry` means a verified failure. A thrown error, `stop`, timeout, provider failure, refusal or an unverified vote through `/v1/feedback` supplies no training label. Without `requiredCheck`, select the configured check with `x-smartroute-check`. An unchecked request can use a learned preference but cannot contribute observations.

1. Replay representative, read-only cases through `POST /v1/chat/completions` with a pinned target and the named check. For each case repeat the same messages and sampling settings with `smartroute_context.mode` set to `full`, `local` and optionally `semantic`. Include an encoder for semantic retrieval. The first verified result per delivered strategy counts while the case is in memory. If the selector abstains and sends full history, the result belongs to full.
2. Request `{"mode":"learned"}` in `smartroute_context`. In `shadow` mode the gateway serves adaptive selection and reports the recommendation. Inspect `context[model].learning` in a preview or receipt for the baseline, group, eligible evidence and suggested strategy. Adaptive safety checks can keep full history before learning runs.
3. Save the authenticated client's `GET /v1/context-outcomes` response as a trusted snapshot. Supply it as `seed` when restarting. Use `frozen` to apply the snapshot to unseen cases without updating it. Use `active` to apply recommendations and continue collecting verified pairs. A new check version or model should start with fresh evidence.

The learner separates clients, target IDs and two groups of questions, those with a clear lexical match and those requiring semantic retrieval. Use a separate client and versioned verifier for each workload. Each comparison requires a full answer and a shortened answer for the same original request. The default minimum is five pairs per strategy. Until a strategy qualifies, the gateway uses adaptive selection. A shortened strategy needs at least one pass and zero cases where full passed but the shorter answer failed. Among qualifying options, rank by `(passes - fullPasses) / (pairs + 2)`, breaking ties by mean estimated input reduction. If all sufficiently sampled options fail the quality rule, send full history. A single regression can exclude a strategy for the lifetime of a snapshot. Review stale evidence before reuse. This is a conservative heuristic, not a statistical guarantee.

By default, pairing is process-local, even with a shared budget ledger. Each client keeps up to 512 keyed request digests and temporary verdicts, with the oldest evicted first. Replaying an evicted case can count again. Snapshots contain aggregate counters and summed reduction fractions only. They omit the pending pairs, message text and vectors. Keep paired calls on the same instance. The runtime does not merge snapshots across replicas.

See the [held-out test](experiments/semantic/README.md#learning-from-verified-outcomes) for the frozen policy and comparison procedure.

### Balance quality, cost and uncertainty

Use the same verifier, paired examples and client configuration as above. Set the client's learning options as follows and request `{"smartroute_context":{"mode":"balanced"}}` in the chat body.

```js
contextLearning: {
  check: "supportV1", mode: "shadow", minimum: 5, seed,
  tradeoff: { valueMicros: 2500, risk: 1, maxLoss: 0.10 }
}
```

Start in shadow mode to serve adaptive decisions and inspect `context[model].learning` in receipts. Switch to frozen for a fixed snapshot or active to continue collecting verified pairs. In both serving modes, balanced keeps full history when evidence is sparse or no shorter option clears the thresholds. Adaptive safeguards still take precedence. Learning requires paired examples, so serving a single strategy alone cannot establish how the alternatives would have performed.

Each eligible strategy gets a win when only its answer passes, a loss when only full history passes and a tie otherwise. A Jeffreys prior over the four paired outcomes gives a posterior mean advantage of `(wins - losses) / (pairs + 2)`. The gateway subtracts `risk` times the posterior standard deviation. The defaults above are policy choices.

- Increase `risk` to penalize uncertainty more strongly. This score is not a confidence limit.
- `maxLoss` rejects an adjusted advantage below −0.10 by default, regardless of savings. It cannot guarantee a production error rate. Each strategy also needs the minimum pair count and at least one pass.
- `valueMicros` is the value of one additional correct answer in microdollars. At 2500, a one percentage point advantage is worth 25 microdollars. Raise this value to favor quality.

The highest positive `adjusted + savedMicros / valueMicros` wins against full history at zero. Savings use this request's estimated input reduction and configured input price. They exclude output length, cache discounts, retrieval compute and possible retries. Inspect each candidate's evidence and rejection reason before changing defaults. Revalidate after model, pricing or traffic changes. See the [paired Gemini evaluation](experiments/semantic/README.md#balancing-quality-cost-and-uncertainty).

### Share verified outcomes across workers on one host

Use Node 22.13+ and a dedicated connection per process to the same local file. Pass the following object as `contextLearning.storage` with shadow or active learning. Omit `seed`. For an immutable evaluation, export a snapshot and use frozen mode without storage.

```js
import { DatabaseSync } from "node:sqlite";

const database = new DatabaseSync("./verified.sqlite");
database.exec("PRAGMA journal_mode=WAL; PRAGMA busy_timeout=20");
const storage = {
  database,
  namespace: "support-v1",
  secret: process.env.CONTEXT_HMAC_SECRET
};
```

Use a private directory and a dedicated random secret of at least 32 characters shared by the workers. Scope includes namespace, client key environment variable name and verifier name. Keep those identifiers stable and unique across deployments. Bump the namespace if model IDs are reused for different models or retrieval settings change. Rotating the secret isolates old records. Plan retention for old scopes separately.

One transaction records a verdict and any newly completed comparisons. SQLite retains 512 recent request digests and associated verdicts per scope, plus cumulative counters. Neither messages nor answers are written. A replay after eviction can count again. Storage is synchronous, so keep lock waits short and test throughput under load. Do not share the file over a network drive. Close the connection after gateway drain.

On a read error active learning selects full history and marks `learning.unavailable`. Shadow continues serving adaptive. Snapshot reads return 503. Failed writes drop that observation and increment `smartroute_context_write_errors_total` without discarding a verified response. Monitor this counter and investigate contention before relying on the sample.

### Check a candidate before rollout

Use `contextGate` offline on one fixed, representative holdout with one independently sampled conversation per ID. Select the baseline, candidate, thresholds and sample size before evaluation. Keep tuning data separate. A gate failure means retain the current configuration. The helper never changes gateway settings.

```js
import { contextGate } from "smartroute/gateway";

// Each row contains { id, baseline: { passed, micros }, candidate: { passed, micros } }.
// Include attempts, retries and relevant compute in each total cost.
const result = contextGate(verifiedPairs, {
  maxRegression: 0.05,
  minSavings: 0.10,
  confidence: 0.95
});
console.log(result);
if (!result.pass) process.exitCode = 2;
```

The example defaults require at least 10% observed cost savings and a one-sided 95% Clopper–Pearson upper bound of at most 5% on the probability of a candidate failure **given a correct baseline answer**. With zero regressions this takes at least 59 correct baseline answers. Wins on other cases cannot offset regressions. No baseline successes or zero baseline spend blocks promotion. Cost is an observed total without a confidence bound. Use a separate absolute quality requirement if the existing baseline is unreliable.

Score both strategies against the same application check and include failures. Keep IDs unique and avoid repeated users or correlated templates. Repeatedly peeking at the gate, selecting the best of several candidates on the holdout or recycling training cases invalidates the nominal confidence interpretation. Recheck critical cohorts individually with appropriate multiplicity control before broad deployment.

### Follow linked evidence in closed-book QA

Use `smartroute_context: { mode: "evidence" }` with the same trusted batch encoder as semantic selection. This mode is for questions that must be answered from the conversation. It changes the prompt when compression succeeds. It appends a fixed instruction to the first system message (or adds one) asking the model to verify each link, avoid unsupported inference and report missing information in the requested format. Retrieved content stays in its original roles. Set `context.grounding: false` in the gateway configuration to use evidence selection without changing system text. The setting affects evidence mode alone.

For example, the question “Where does the night librarian's bus terminate?” may need three separate notes identifying the librarian, their bus and its terminal. The selector combines rare exact terms with embedding similarity, preserves near ties and follows shared names, identifiers and sparse terms up to three edges from the initial matches. It selects whole turns in order and preserves the recent tail. The gateway uses full history for risky revisions, weak or diffuse evidence, excess depth, encoder failures or less than 10% estimated reduction. Full-history fallback sends the original prompt unchanged.

Inspect `context[model].evidence` on previews and receipts for the number of anchors, expansion depth, additional turns and initial support type. These are retrieval diagnostics. A missing capitalized name or identifier can trigger full history with `missing_reference` or `unmatched_identifier`. Capitalization and shared words are imperfect signals. They cannot prove that the requested relation holds, and the model can still guess. Use application checks for consequential answers.

#### Require specific evidence before spending

When your application knows which record must be present, add literal requirements to an evidence request.

```json
{
  "smartroute_context": {
    "mode": "evidence",
    "require": [["order A-12", "delivered"], ["parcel", "pharmacy"]]
  }
}
```

Each inner group must appear within one earlier user or assistant message. Groups can match different messages. The system prompt and current question cannot satisfy them. Matching uses Unicode NFKC normalization, lowercase text, collapsed whitespace and literal phrases with word boundaries. Supply 1–8 groups of 1–6 phrases each, up to 96 UTF-16 code units per phrase. This option supports plain text conversations without tool calls.

If a group is absent, both preview and completion return HTTP 422 with `{"error":"missing_evidence","missing":[0]}` (zero-based group indices) before encoding or provider spending. Look up the missing record or ask for clarification. Monitor `smartroute_missing_evidence_total`. If compression would remove the required match, full history is used with reason `required_evidence`. Requirements are caller-supplied filters. A statement denying delivery can contain the word “delivered”, so always verify the meaning against trusted records.
