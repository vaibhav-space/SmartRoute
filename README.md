# SmartRoute

[![CI](https://github.com/vaibhav-space/SmartRoute/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/vaibhav-space/SmartRoute/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/vaibhav-space/SmartRoute)](https://github.com/vaibhav-space/SmartRoute/releases)
[![MIT](https://img.shields.io/badge/license-MIT-185443)](LICENSE)

**Pick the model. Check its work.** SmartRoute is an open-source, OpenAI-compatible LLM gateway. It can choose a model for each task, check the answer against your application’s rules, and retry within budget. Every attempt appears in one receipt.

[Interactive walkthrough](https://vaibhav-space.github.io/SmartRoute/) · [Quickstart](#quickstart) · [Inspect 40 requests](https://vaibhav-space.github.io/SmartRoute/#results) · [Gateway guide](GATEWAY.md) · [TypeScript API](LIBRARY.md)

[![SmartRoute’s glass gateway. Open the interactive walkthrough to follow a request through routing, verification and delivery.](assets/home.png)](https://vaibhav-space.github.io/SmartRoute/)

## Which order did the customer mean?

> It was either QR-780 or Zm-410. Which one should I track? Ask me for the ID.

An order ID can be valid and still be the wrong one. For this support test, the application required the model to ask for clarification and leave the ID empty.

| Decision | What happened |
| --- | --- |
| Route | SmartRoute chose Gemini 3.1 Flash-Lite. The same routing policy sent a refund eligibility question straight to 3.5 Flash-Lite. |
| Check | The first answer failed the application’s exact JSON check. SmartRoute held it back. |
| Retry | The budget allowed a second attempt. Gemini 3.5 Flash-Lite passed the same check. |
| Return | The application received `{"action":"clarify","value":""}`. The two attempts took 2.60 seconds and cost an estimated $0.000118 in total. |

[Inspect the recorded attempts](reports/launch/pool.json) (entry `i: 2`) · [Read the test cases](experiments/launch/cases.mjs) · [See what happens when both models fail](https://vaibhav-space.github.io/SmartRoute/#demo)

**Your application defines correctness.** Use an independent check such as an order lookup, policy rule, or test suite. Without one, a plausible but incorrect answer can pass through. [Write an answer check](GATEWAY.md#validate-answers-before-returning-them)

## Quickstart

Run two gateways, a shared SQLite coordinator and an MCP client with Node.js 22.13+. The demo replays 30 recorded Gemini answers offline after installation. No provider key required.

```sh
git clone https://github.com/vaibhav-space/SmartRoute.git
cd SmartRoute
npm ci
npm run fleet
```

Watch the second gateway use checks from the first. In **shadow mode**, it keeps Gemini 3.5 first and suggests 3.1. In **active mode**, it sends the math task to 3.1 first. Gemini 3.1 passed one of three math checks and 3.5 passed none. That small sample illustrates the switch. Both still need verification. [Explore the two-gateway demo](FLEET.md)

## What changes a routing decision?

| Question | How SmartRoute handles it |
| --- | --- |
| Should a harder task go straight to a stronger model? | [Adaptive routing](GATEWAY.md#choose-a-model-before-the-first-request) considers task difficulty and your model ranking. With retry estimates configured, it can account for the cost of resending the conversation. |
| How much chat history should travel with the request? | [Context selection](GATEWAY.md#control-history-when-switching-models) can follow related facts across messages, retrieve by meaning locally, or keep the full conversation when evidence is uncertain. |
| Can another gateway use the same budget? | A [shared ledger](FLEET.md#share-a-budget) reserves funds before dispatch. The coordinator also lets gateways share [verified outcomes](FLEET.md#learn-from-application-checks) without storing prompts in the ledger. |
| Why did a request fail or cost more than expected? | [Request receipts](GATEWAY.md#inspect-a-failure-or-an-unexpected-bill) show the route, attempts, check results and estimated spend. [MCP tools](FLEET.md#connect-an-mcp-client) expose previews, budgets and receipts to agents. |

Adaptive routing and outcome learning are opt-in. By default the gateway keeps your configured model order and sends the full conversation. A rejected answer never becomes part of the next prompt.

## What the tests showed

**32 verified answers, 8 withheld.** On 40 synthetic support requests sent to two Gemini models, 28 passed on the first attempt and four more passed after fallback. Seven failed the application checks and one hit a provider outage. Six of the eight withheld requests involved math. [Inspect every request](https://vaibhav-space.github.io/SmartRoute/#results)

Three separate experiments isolate the tradeoffs.

| Experiment | Result | Limitation |
| --- | --- | --- |
| [First model choice](experiments/launch/README.md#first-choice-routing) | Adaptive routing got 27/40 correct on the first attempt. Each fixed model got 25/40. | The difference was inconclusive. Rules drove these choices. The test does not establish a gain from learning. |
| [Long conversations](experiments/semantic/README.md#linked-evidence-results) | Selecting evidence used 12,718 input tokens versus 23,067 with full history. Scores were 31/40 and 29/40 respectively. | Both approaches missed three of ten questions with missing information. |
| [SQL verification](SQL_REPLAY.md) | The verified cascade got 16/18 correct at 39% lower estimated cost than always using 3.5, which got 15/18. | Always using 3.1 was cheaper. The cascade was slower and accepted one wrong answer. |

Results are specific to these workloads. Costs use configured prices and can include reservations when usage is unknown. Provider invoices may differ.

```sh
npm run launch:report  # Recompute the paired first-choice comparison
npm run sql            # Replay the SQL evaluation with Python 3.11+
```

For fresh provider calls, set `GEMINI_API_KEY` in your shell and run `npm run live`. This separate three-request demo can make up to six paid attempts under a $0.006 estimated allocation. Import `run.local.json` under **Run totals and local import** in the [interactive demo](https://vaibhav-space.github.io/SmartRoute/#demo).

## Connect an application

With Ollama running and a model installed, start the gateway and discover local models.

```sh
node bin/smartroute.mjs serve --discover http://127.0.0.1:11434/v1
```

Preview a route from a second terminal without running inference.

```sh
curl -s http://127.0.0.1:8787/v1/route \
  -H 'Content-Type: application/json' \
  -d '{"model":"auto","messages":[{"role":"user","content":"Review this diff."}]}'
```

For inference, point your OpenAI client at `http://127.0.0.1:8787/v1`. Choose `auto`, `eco`, `local` or an explicit model ID. Discovery defaults prices to zero. Set prices and check capabilities before enforcing budgets.

[JavaScript example](examples/chat.mjs) · [Python example](examples/chat.py) · [Provider configuration](examples/providers.json) · [Model discovery](FLEET.md#connect-your-models)

## Operating limits

- **Streaming** — Application checks require buffered answers. Fallback stops once output is committed.
- **Shared budgets** — The SQLite coordinator is a single point of failure. An outage blocks new paid work. A hard crash can leave funds reserved. Receipts stay on the originating gateway.
- **Load** — In a [duplicate-request test](experiments/launch/README.md#concurrency-and-installation), 200 concurrent requests across four tenants shared four Gemini calls. The largest live batch of independent calls was five. See [concurrency limits and graceful shutdown](GATEWAY.md#deployment-checks-and-shutdown).
- **Privacy** — Keep provider keys server-side. A local endpoint may forward prompts to an external service.

## Development

The core library and gateway support Node.js 20.19+ with zero runtime npm dependencies. Use Node.js 22.13+ for the full demo.

```sh
npm run check          # Type checks, tests, build and HTTP integration
npm run test:home      # Homepage interactions in Chrome
node tests/package.mjs # Install and test a packed archive offline
```

[Core router](src/portfolio.ts) · [Gateway](lab/gateway.mjs) · [Concurrency tests](tests/cluster.mjs) · [Evaluation methodology](EVALUATION.md) · [Releases](https://github.com/vaibhav-space/SmartRoute/releases)

Maintained by [Vaibhav](https://github.com/vaibhav-space). Licensed under [MIT](LICENSE).
