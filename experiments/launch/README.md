# Launch validation

**Recommendation — launch as a developer gateway with application checks.** Full-history versus compressed-history results answer a different question. This experiment measures whether the first model was a good choice and what happens when the answer is actually checked.

## First-choice routing

We froze the 40 gateway previews before asking either Gemini model to answer. The [cases](cases.mjs) contain eight examples each for lookup, tracking, ambiguity, refund eligibility and arithmetic. These are synthetic support tasks with new prompts and similar structure to the training tasks. Each answer must match the whole expected JSON object. The named check knows the reference answer.

The adaptive policy used two ordered targets and the optional local MiniLM predictor trained on 15 archived pairs. The rules picked 3.5 for all 16 policy and arithmetic requests. For the other 24 requests the semantic predictor abstained due to insufficient matched examples. Rules chose 3.1. **These scores validate the rules on this suite. They provide no evidence of a benefit from learned routing.**

Both models received each request independently at temperature zero with a 192-token cap. Four workers alternated dispatch order. We scored the [recorded responses](../../reports/launch/paired.json) using the model selected by each policy. The adaptive score reuses the selected call. It excludes preview and local encoding time. Provider conditions can change even within the same run.

| Policy | First attempt correct / 40 | First debit USD | Median | p95 | Correct on 32 comparable cases | Comparable cost USD | Correct after same-model retries / 40 | Total debit USD |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Gemini 3.1 Flash-Lite | 25 | 0.002283 | 8.07 s | 18.54 s | 21 | 0.001442 | 26 | 0.002531 |
| Gemini 3.5 Flash-Lite | 25 | 0.006544 | 8.61 s | 15.46 s | 24 | 0.002058 | 31 | 0.007583 |
| SmartRoute adaptive | 27 | 0.003446 | 8.61 s | 18.54 s | 23 | 0.001734 | 28 | 0.003780 |

HTTP failures and malformed answers count as misses. Across 91 attempts there were nine upstream 503 responses and three malformed outputs. One model returned no usable result on case 25 in three attempts. Usable answers were never retried for wrong values. The 32 comparable cases had usable first responses from both models. On this subset adaptive spent 15.7% less than always using 3.5 and lost one correct answer. Filtering failures can introduce selection bias.

The gateway debits use configured prices and a conservative charge when usage is unknown. These are estimates, not invoices. First-attempt latency measures the pinned HTTP round trip. It excludes retries and backoff. Against each fixed policy, adaptive won four cases and lost two on first attempts. The two-sided exact McNemar p-value was 0.6875 for each comparison. This small, templated run does not establish superiority or equal quality.

## What the application received

We separately sent all 40 requests through active automatic routing in batches of five with application verification enabled. [First ten](../../reports/launch/pool.json) · [Remaining thirty](../../reports/launch/remaining.json)

- The actual first target matched the preview on all 40 cases. 28 passed on the first call. Four of five fallback attempts recovered the answer. The gateway returned 32 correct answers and withheld eight. Seven failed application checks and one encountered a provider outage. No wrong answer passed this exact checker.
- Median latency was 6.28 seconds and p95 was 18.64 seconds. The 45 calls cost an estimated $0.003068 including retries. This was a fresh run with different generations and provider conditions.
- We added [verified fallback](../../GATEWAY.md) after observing the strong-first outage. A [separate retest](../../reports/launch/retest.json) of those eight failures recovered the outage case on the first call. Both models failed the checks on the remaining seven. The backup added no wins in this retest. Keep it opt-in. Never rely on a model to perform exact monetary calculations when the application can do the arithmetic directly.

## Concurrency and installation

An initial cold burst hit loopback connection resets on macOS. The listen queue limit was 128. The [instrumented repeat](../../reports/launch/burst.json) retried only failed TCP connection establishment, never a dispatched POST. It needed 132 connection retries across 200 authenticated route previews. A 32-socket keep-alive pool then handled 200 queued previews with 196 ms p95 and zero retries in each of two runs.

With a gateway limit of 256 and explicit request sharing enabled, 200 concurrent chat requests from four tenants joined four live Gemini calls. Each tenant sent 50 identical requests. The first request per tenant ran inference and 196 joined. All responses passed the application grade. Median time was 3.76 seconds and p95 was 7.80 seconds. Neighboring clients could not read the sampled receipts. All tested budgets reconciled with zero outstanding reservations. This measures sharing under duplicates. The largest batch of independent live generations was five. It does not establish capacity for 200 simultaneous unique upstream calls.

Two fresh clones on a warmed development machine each completed the root install and offline fleet demo in about six seconds. The separate live demo took roughly 8 and 20 seconds with an existing Gemini key. Both delivered two verified responses and withheld an incorrect calculation. Setup time excludes installing Node, obtaining credentials and installing the optional semantic encoder. Root and optional npm audits reported zero advisories after dependency updates.

## Reproduce

Node 22.13+ is recommended. Run from the repository root. The first report needs no key or model. The optional audit requires the [semantic dependencies](../semantic/README.md) and checks that all first choices can be rebuilt locally. The first encoder run downloads pinned model files.

```sh
npm ci
npm run launch:report
npm ci --prefix experiments/semantic --ignore-scripts
npm run launch:audit
```

For fresh paid requests set GEMINI_API_KEY in the environment. Run the following individually. The paired collector exits 2 after writing results if any model exhausts three attempts. This remains a scored failure. Use `--resume` on that collector to continue interrupted work. Fresh runs replace local snapshots. The retest uses the original eight failed case IDs.

```sh
node experiments/launch/live.mjs
node experiments/launch/burst.mjs
node experiments/launch/pool.mjs
node experiments/launch/pool.mjs --remaining
node experiments/launch/pool.mjs --retest
npm run launch:report -- --local
```
