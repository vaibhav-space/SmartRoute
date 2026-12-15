# Two gateways, one budget, one learning history

From a checkout with Node 22.13+ run `npm ci && npm run fleet`. [The example](examples/fleet.mjs) runs two official MCP clients over stdio, two HTTP gateways and a temporary SQLite coordinator. Only the provider is replayed. No API key is needed.

The clients discover two models and pin requests to collect comparable results. Application checks grade 30 recorded Gemini answers from the training split. The first gateway rates each completed request. The second sees the same balance and scores. The example asserts that all reservations settled and compares two previews of a discount calculation with per-unit rounding and shipping.

| Math example | Result |
|---|---|
| Configured first choice | Gemini 3.5 Flash-Lite |
| Checks passed | 3.5 passed 0/3 and 3.1 passed 1/3 |
| Shadow | Keeps 3.5 and suggests 3.1 |
| Active | Selects 3.1 |

Both models performed poorly on this tiny sample. A relative preference does not imply a reliable answer. It cannot establish general model quality. With GEMINI_API_KEY set, `npm run fleet -- --live` discovers the Gemini catalog and sends one paid ID extraction request with a fresh 1,000-microdollar allocation. One rating cannot trigger a switch. Both demos delete the temporary database on exit.

## Connect your models

```sh
node bin/smartroute.mjs discover http://127.0.0.1:11434/v1 ollama > models.local.json
# Or use an OpenAI-compatible server with an environment variable for authentication
node bin/smartroute.mjs discover https://inference.example.org/v1 openai PROVIDER_KEY
# Quick local startup using the OpenAI-compatible catalog
node bin/smartroute.mjs serve --discover http://127.0.0.1:11434/v1
```

Discovery reads one configured host at startup via /models or [Ollama tags](https://docs.ollama.com/api/tags). It never downloads weights. Review the generated targets before deploying. Remove non-chat entries, check streaming, tools, JSON, context and output limits, and set prices in USD per million tokens. Defaults assume zero cost. A loopback server may itself forward to a hosted provider. Re-run discovery when models change.

## Share a budget

Use [the sample gateway](examples/replica.json) with local llama3.2 and GEMINI_API_KEY, or replace its targets with your reviewed ones and update the allowlist. Configure two distinct random secrets in the environment. SMARTROUTE_LEDGER_TOKEN belongs to the coordinator and trusted gateways only. ASSISTANT_TOKEN belongs to the gateways and their client. Launch these in separate terminals with matching values.

```sh
node bin/smartroute.mjs ledger examples/ledger.json
PORT=8787 node bin/smartroute.mjs serve --config examples/replica.json
PORT=8789 node bin/smartroute.mjs serve --config examples/replica.json
```

The [ledger](examples/ledger.json) grants assistant 50,000 microdollars ($0.05) across both gateways. For separate hosts use a private HTTPS reverse proxy to the coordinator and update ledger.url. Keep the SQLite database on persistent local storage. Use one coordinator. Each account shares spend and learning across all credentials assigned to it. Use distinct accounts for independent tenants and stable model IDs across replicas.

- Each attempt must reserve funds atomically before dispatch. Exhaustion returns 429. Coordinator outages block new dispatches. [Usage estimates](GATEWAY.md#give-an-agent-a-budget) can differ from provider invoices.
- Balances survive restarts. There is no automatic reset, compaction or failover. A crash between reservation and settlement can leave funds held indefinitely. Reconcile against provider records before adjusting limits. Back up SQLite with its WAL and monitor disk growth.
- Receipts, caches and circuit breakers stay on each gateway. The ledger stores attempt IDs, amounts, trace IDs, model IDs, task types and pass/fail values. It does not need prompts or answers.

## Connect an MCP client

Configure a [stdio client](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) with command `node` and arguments `["/absolute/path/to/smartroute/bin/smartroute.mjs","mcp"]`. Set SMARTROUTE_URL to http://127.0.0.1:8787/v1 and inject the value of ASSISTANT_TOKEN as SMARTROUTE_CLIENT_KEY through the client's secret settings.

| Arguments added after mcp | Tools enabled |
|---|---|
| None | list_models, preview_route, get_budget, get_receipt, get_outcomes |
| --allow-inference | ask_model, which can spend money |
| --allow-feedback | rate_answer, which can influence future routes |

Keep feedback permission with a trusted evaluator. The gateway checks attribution but cannot verify a client's grade. Flags restrict this MCP session only. A holder of the underlying client token can call the HTTP API directly.

## Learn from application checks

Start with learning set to shadow. Capture x-trace-id from a completed inference. After checking the answer against a test, schema or user decision, send the actual result to the **originating gateway** while the receipt is among that client's latest 100.

```sh
curl -s http://127.0.0.1:8787/v1/feedback \
  -H "Authorization: Bearer $ASSISTANT_TOKEN" -H 'Content-Type: application/json' \
  -d "{\"traceId\":\"$TRACE_ID\",\"passed\":true}"
curl -s http://127.0.0.1:8789/v1/outcomes -H "Authorization: Bearer $ASSISTANT_TOKEN"
```

Only successful, uncached inferences qualify. Duplicate ratings return 409. The gateway derives model and task from the receipt. With budgetMicros alone, outcomes are in memory.

Inspect learning in POST /v1/route. A rating applies only to the same task type, topic, difficulty, context size (under 4,096 estimated input tokens or longer), check name and output mode. English return and shipping phrases receive specific labels. Other topics fall back to the classifier task type. This is a heuristic and can miss paraphrases. The receipt shows the profile. Upgrade the ledger before the gateways. Older rows without a scope remain visible but cannot influence scoped decisions. Each score is (passes + 1) / (samples + 2). Both models need at least five samples per task by default (minimum is configurable down to two). A challenger needs a ten percentage point lead. Collect representative samples with pinned requests. There is no automatic exploration or time decay. Check for selection bias before switching learning to active and restarting. Active mode can reorder eligible portfolio candidates for auto and local. Pinned routes, eco, explicit preferences and trained strategies retain priority. Return to shadow to stop reordering, or omit learning to disable it.

### Learn directly from answer checks

In an embedded gateway with trusted answer checks, enable learnFromChecks on a client that already has learning set to shadow or active. An accept records a pass and a retry records a failure against the actual model for that attempt, even when another model ultimately answers. A successful automatic rating blocks duplicate manual feedback. The receipt lists each recorded verdict under attempts[].evidence. An unavailable feedback store is reported there. Terminal stops, malformed outputs, transport failures and timeouts do not become quality labels.

Use stable, versioned check names for comparable tasks. A check that accepts every well-formed JSON object only measures formatting. Restrict access to a trusted app and set requiredCheck when the client must always be evaluated. Omit learnFromChecks to keep manual grading. No additional provider requests are made for grading by the gateway.
