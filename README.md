# SmartRoute

[![CI](https://github.com/vaibhav-space/SmartRoute/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/vaibhav-space/SmartRoute/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/vaibhav-space/SmartRoute)](https://github.com/vaibhav-space/SmartRoute/releases)
[![MIT](https://img.shields.io/badge/license-MIT-185443)](LICENSE)

**An OpenAI-compatible gateway for applications that can check a model's work.** Start with the lowest estimated cost, validate the answer in your own code, and try a second eligible model if needed. Inspect every attempt through one request receipt.

[Explore the interactive gateway](https://vaibhav-space.github.io/SmartRoute/) · [Download the latest release demo](https://github.com/vaibhav-space/SmartRoute/releases/latest/download/SmartRoute.html) · [Watch the SQL walkthrough](showcase/smartroute.mp4) · [Gateway guide](GATEWAY.md) · [TypeScript API](LIBRARY.md)

[![Explore the SmartRoute gateway and replay verified requests](assets/home.png)](https://vaibhav-space.github.io/SmartRoute/)

[Live routing and load tests](experiments/launch/README.md) · [Context retrieval evaluation](experiments/semantic/README.md#linked-evidence-results)

In a checked run on 40 synthetic support requests with two real Gemini models, SmartRoute delivered 28 verified answers on the first call and recovered four through fallback. It withheld eight. The application supplied an exact answer key. Run `npm run launch:report` from a checkout to inspect the separate first-choice comparison and costs without a provider key.

## Follow a real request

Open the [request replay](https://vaibhav-space.github.io/SmartRoute/#demo) or run **SmartRoute.html** locally. The three tabs show [one recorded run](reports/live.json) with two Gemini Flash-Lite models. No hosting, browser API key or account required.

| Request | First attempt · 3.1 | Second attempt · 3.5 | Application received |
|---|---|---|---|
| Refund eligibility | Provider HTTP 503 | Passed | Ask for clarification |
| Order lookup | Passed | Skipped | AB-100 |
| Discount calculation | Wrong result | Wrong result | HTTP 503, no verified answer |

The refund request took 13.66 seconds. The gateway accounted for 627 microdollars across all five attempts, including a 429-microdollar reservation for the provider error with missing usage. These are estimates. The [demo checker](examples/live.mjs) knows the expected JSON for each fixed task. Your application supplies its own independent check.

## Run it

Use Node 22.13+ for the full demo. The core library and gateway support Node 20.19+ with zero runtime npm dependencies.

```sh
git clone https://github.com/vaibhav-space/SmartRoute.git
cd SmartRoute
npm ci
npm run fleet
```

The offline replay sends 30 recorded answers through two gateways and the official MCP client. See how shared outcome history changes the math route in active mode while shadow mode keeps the original choice. [How the experiment works](FLEET.md)

For a fresh run, set GEMINI_API_KEY in your shell and run `npm run live`. This sends three fixed prompts with up to six paid attempts under a $0.006 estimated allocation. Open **run.local.json** in the downloaded demo to inspect your results. Provider availability, latency and answers vary.

## Connect an application

Start an existing local OpenAI-compatible model server first. This example uses the Ollama endpoint on port 11434.

```sh
node bin/smartroute.mjs serve --discover http://127.0.0.1:11434/v1
```

Preview a decision from another terminal without running inference.

```sh
curl -s http://127.0.0.1:8787/v1/route \
  -H 'Content-Type: application/json' \
  -d '{"model":"auto","messages":[{"role":"user","content":"Review this diff."}]}'
```

For inference, set your OpenAI client's base URL to `http://127.0.0.1:8787/v1`. Use `auto`, `eco`, `local` or an explicit target ID. Review discovered capabilities and prices before enabling budgets. Discovery defaults prices to zero.

[JavaScript](examples/chat.mjs) · [Python](examples/chat.py) · [Provider configuration](examples/providers.json) · [Custom answer checks](GATEWAY.md) · [MCP tools](FLEET.md#connect-an-mcp-client)

## When does verification pay off?

We replayed 36 recorded Gemini responses to 18 SQL questions about this repository. The cascade checked query results against a Python reference and counted rejected attempts in spend.

| Strategy | Correct | Wrong | Withheld | Estimated total | Median provider time |
|---|---:|---:|---:|---:|---:|
| Always 3.1 Flash-Lite | 15 | 3 | 0 | $0.001817 | 2.04 s |
| Always 3.5 Flash-Lite | 15 | 3 | 0 | $0.003683 | 1.69 s |
| Verified cascade | 16 | 1 | 1 | $0.002251 | 2.29 s |

The cascade cost 39% less than always using 3.5 on this small workload. Always using 3.1 was cheaper and both individual models had lower median latency. [Question 14](SQL_REPLAY.md#three-decisions-worth-inspecting) shows a false acceptance when two incorrect queries produced empty results. This sample cannot establish general savings.

Reproduce with `npm run sql` (Python 3.11+) and open [reports/sql.html](reports/sql.html) locally. For a separate routing experiment, see the [paired evaluation](reports/paired.md), [dataset](fixtures/gemini.jsonl) and [methodology](EVALUATION.md).

## Operating boundaries

| Concern | Behavior |
|---|---|
| Overload and restarts | Configurable concurrency, 503 with Retry-After, health and readiness probes, graceful shutdown. [Operational guide](GATEWAY.md#deployment-checks-and-shutdown) |
| Shared spend | A single SQLite coordinator reserves funds across replicas. Outages block new paid work. A hard crash can leave funds held. No automatic failover. [Deployment](FLEET.md#share-a-budget) |
| Outcome learning | Only authenticated, completed receipts qualify. Shadow mode previews changes. Scores depend on representative feedback. [Scoring](FLEET.md#learn-from-application-checks) |
| Streaming | Fallback stops once output is committed. Application checks require buffered answers. Receipts stay on the originating gateway. |
| Privacy | Keep provider keys server-side. Loopback endpoints may relay requests externally. Review provider settings before sending sensitive data. |

## Verify the build

```sh
npm run check       # type checks, unit tests, build and HTTP integration
npm run test:home   # offline Chrome interactions at four viewport widths
node tests/package.mjs  # install a packed archive offline and test imports and CLI
```

[Gateway implementation](lab/gateway.mjs) · [Concurrency and restart tests](tests/cluster.mjs) · [Core router](src/portfolio.ts) · [Release files](https://github.com/vaibhav-space/SmartRoute/releases)

## License and scope

SmartRoute is maintained by [Vaibhav](https://github.com/vaibhav-space/SmartRoute) under the [MIT License](LICENSE). It includes a local classifier, token estimator, portfolio design, model catalog, eligibility diagnostics, a multi-provider gateway, application checks, evaluation tools, shared budgets and outcome-based routing.
