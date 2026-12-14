# Verified SQL routing

SmartRoute can spend more on a second model when a concrete check fails. The core [runCascade](src/cascade.ts) function accepts a candidate list, a reservation per attempt, a provider callback and a verifier. Applications can supply the candidates from a successful `tryRoute` decision. The SQL experiment deliberately fixes the order to isolate the effect of verification.

## Reproduce the experiment

Use Node 20.19+ and Python 3.11+ with SQLite support. No pip packages or API key are needed for replay.

```sh
npm ci
npm run check
npm run sql
# Open reports/sql.html in a browser. Arrow keys change the question.
```

The CLI also supports `node bin/smartroute.mjs sql my-report`. The output includes a standalone HTML viewer and JSON with both answers, sample checks, final outcomes, provider latencies and charged attempts. Compare the alternatives with the three policy buttons. The saved report can be opened directly without installing anything.

For a fresh **paid** request, export GEMINI_API_KEY in your shell and use `node bin/smartroute.mjs sql-live 12`. This sends a fixed question and schema to Google. It never sends Git data. The live path [checks the sample first](lab/sql/live.mjs) and evaluates the full history only after deciding. Results can vary. The CLI runs model-generated SQL locally in a short-lived Python subprocess. Use a disposable, isolated environment for untrusted queries.

## Evidence and scoring

- [106 file changes](fixtures/sql/history.json) in 17 real revisions through [25e07ea](https://github.com/vaibhav-space/SmartRoute/commit/25e07ea0bda2e4b1b418cb99fdf8e0695c3a533e). Each row holds a chronological revision number, path, additions and removals. Binary files are excluded. Rebuild from a full clone with `python3 lab/sql/history.py > /tmp/history.json` and compare against the fixture.
- [18 questions](lab/sql/questions.mjs), [36 recorded responses](fixtures/sql/responses.jsonl). The tasks include running totals, medians, first appearances, consecutive runs and file churn. Every question has an answer from both Gemini 3.1 Flash-Lite and Gemini 3.5 Flash-Lite. A separate exploratory 3 Flash Preview run timed out after two answers and was excluded in full. Capture resumed after temporary upstream errors. No answer was replaced on the basis of correctness.
- [Collection](lab/sql/collect.mjs) used temperature zero, minimal thinking, and up to 384 output tokens. For a fresh paired capture run `node lab/sql/collect.mjs` with your key set. This writes an ignored local file and skips existing model/prompt hashes. To grade that file without modifying the reference report, run the following in the repo root.

```sh
node --input-type=module -e 'import {audit,parse} from "./lab/sql/audit.mjs"; console.table((await audit(parse("fixtures/sql/trial.local.jsonl"))).policies)'
```

- [Python reference functions](lab/sql/verify.py) compute the expected result with ordinary collections and arithmetic. SQLite runs each model query on a read-only in-memory copy with an authorizer, size limits and a VM instruction cap. The parent imposes a timeout. These are guardrails, not a general SQL sandbox. The scorer compares ordered result rows, ignoring column aliases. A match on a particular dataset does not prove a query is logically correct.
- The gate compares rows on revisions 1–8. On a mismatch, the cascade tries 3.5 Flash-Lite. If neither answer passes, it abstains. Final scoring uses all 17 revisions, including the original eight. The additional nine can expose a false acceptance. Replay computes both outcomes in a batch but the routing callback receives only sample results. No full-history answers are used to choose a model.
- The two models were collected independently. The verified policy is a replay of 20 of those 36 responses. Collection spend differs from serving spend. Estimates use [Google's standard Gemini prices](https://ai.google.dev/gemini-api/docs/pricing) in USD per million input/output tokens, 0.25/1.50 for 3.1 Flash-Lite and 0.30/2.50 for 3.5 Flash-Lite. We count total tokens minus prompt tokens as output and round estimated cost up to a microdollar per attempt. The example reserves cost for 512 input and 384 output tokens under a 2,000 microdollar ceiling. Provider usage can exceed a reservation. The core records the overrun and stops, without reversing incurred charges.
- Median time uses the sum of selected recorded provider durations per question. It excludes local verification, collection retries and throttling. Costs include rejected attempts and abstentions. The rounded reduction is 1 − 2,251 / 3,683 = 38.9% against always using 3.5 Flash-Lite. The cascade costs 23.9% more than always using 3.1. One extra correct answer is a small difference. This benchmark cannot establish a production savings rate.

## Three decisions worth inspecting

| Case | Result | What happened |
|---|---|---|
| 12 | Recovered | The cheap query lost files with a single edit. The second model returned the correct paths. |
| 13 | Abstained | Both SQL answers removed revision 1 before computing LAG. The change for revision 2 became NULL. |
| 14 | False acceptance | A query excluded paths with exactly two edits. On the small sample there were no repeated paths. Two empty results matched. On the full history the missing paths became visible. |

A useful next experiment would measure a checker that requires a nonempty example of the behavior under test. Freeze that rule before collecting a new set of questions. The current results retain the original failure.

## Design references

[FrugalGPT](https://arxiv.org/abs/2305.05176) motivated the model cascade. [RouteLLM](https://github.com/lm-sys/RouteLLM) illustrates cost-quality calibration. [Promptfoo](https://github.com/promptfoo/promptfoo) inspired inspecting responses side by side. SmartRoute's experiment uses deterministic sample execution, explicit attempt budgets and a separate full-history score. SmartRoute's local selector is maintained under [vaibhav-space/SmartRoute](https://github.com/vaibhav-space/SmartRoute).
