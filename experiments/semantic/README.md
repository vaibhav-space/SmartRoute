# Can a paired router avoid the wrong first call?

From a checkout with Node 22.13+ and a built dist directory, run the following.

```sh
npm ci --prefix experiments/semantic --ignore-scripts
node experiments/semantic/evaluate.mjs
OFFLINE=1 SIMILARITY=0.60 node experiments/semantic/evaluate.mjs
```

This optional experiment installs Transformers.js separately. The first run downloads a pinned quantized [MiniLM model](https://huggingface.co/Xenova/all-MiniLM-L6-v2/tree/751bff37182d3f1213fa05d7196b954e230abad9) with checksums, then performs embedding on the CPU. Reinstalling the experiment removes its model cache. The gateway package contains neither model weights nor an inference runtime.

## Recorded Gemini evaluation

Only the 15 training prompts with answers from both models enter the retrieval index. The experiment then sends each of 15 held-out prompts through the real gateway preview endpoint. It looks up the recorded answer and cost for the first model selected. No live generation, retries, embedding cost or latency are included.

| First model policy | Correct out of 15 | Estimated USD |
|---|---:|---:|
| Always 3.1 Flash-Lite | 9 | 0.0008377 |
| Always 3.5 Flash-Lite | 12 | 0.0010198 |
| Capability order and difficulty alone | 9 | 0.0009753 |
| Paired router at 0.75 cosine similarity | 12 | 0.0009211 |
| Paired router at 0.60 cosine similarity | 11 | 0.0009410 |

The 0.75 run promoted the three ambiguous parcel requests before dispatch. The lower cutoff recognized another paraphrase containing order IDs but regressed on SR-018. Neither setting rescued the three arithmetic questions. The templates repeat with changed values and we explored thresholds on this same split. This is a diagnostic replay, with no claim of general savings. Compare against the [existing policy replay](../../reports/paired.md), which uses supplied task labels and has a different evaluation protocol.

## Use with your own application

```js
import { createGateway, trainPairRouter } from "smartroute/gateway";

export async function makeGateway(targets, rows, embed) {
  const pair = await trainPairRouter({ weak: "small", strong: "large", rows, embed });
  return createGateway({
    targets,
    adaptive: { order: ["small", "large"], mode: "shadow", pair }
  });
}
```

Use two target IDs in increasing order of capability. Supply one training row per prompt and model, with prompt, model, split set to train and a boolean passed from an independent application check. The embedding callback receives the text and an optional abort signal and returns a numeric vector. Use one trusted, task-appropriate training corpus per gateway. The index is shared across its clients. Never train it on another customer's private questions. Embeddings can reveal sensitive information. A remote callback would transmit text.

The in-memory index uses cosine similarity on the last user turn. For the default eight nearest neighbors at or above 0.75, it requires three matches. Each vote has weight 10 raised to the ratio of similarity to the best match. The score is the weighted fraction of stronger-only passes minus weaker-only passes. A margin of 0.5 promotes the stronger option. This score is an empirical difference, not a calibrated probability. The decision can promote but cannot lower the capability floor. An installed answer check also enables use of the matched weaker failure rate for retry cost estimates. Validate that your check and corpus measure the same outcome. Tools skip prediction. Missing matches, prediction errors and an 800 ms timeout fall back to the configured policy. Use small indexes and an embedder that honors cancellation. The linear scan is synchronous.

Inspect adaptive.prediction via POST /v1/route before switching to active. Keep the full request intact for generation. The last user turn can be ambiguous without history, so evaluate multi-turn conversations separately.

## Prior art

[RouteLLM's similarity-weighted router](https://github.com/lm-sys/RouteLLM/blob/0b64fdafe049e596a3f5657c219329f24af24198/routellm/routers/routers.py#L173-L207) informed the cosine weighting. SmartRoute implements its own two-model pass/fail calculation. [vLLM Semantic Router](https://github.com/vllm-project/semantic-router) is a reference for embedding-based routing. [llm-d Router](https://github.com/llm-d/llm-d-router) addresses a separate problem of choosing serving replicas with prefix cache locality. No cross-model cache reuse is assumed here.

## Context retrieval benchmark

From the repository root, install the optional dependencies as described above. Run the following once to fetch and verify the pinned model if it is not cached.

```sh
node --input-type=module -e 'import {loadModel} from "./experiments/semantic/model.mjs"; await loadModel()'
```

Set `GEMINI_API_KEY` in your shell before the live comparison. The offline flag applies to the embedding model. The comparison still calls Gemini for answers.

```sh
OFFLINE=1 node --test experiments/semantic/check-context.mjs
OFFLINE=1 node experiments/semantic/compare.mjs
node experiments/semantic/report.mjs semantic.local.json
OFFLINE=1 node experiments/semantic/audit.mjs semantic.local.json
```

To resume after provider failures, pass `semantic.local.json` to the comparison script with the same models and unchanged fixtures. It skips HTTP 200 answers even when they failed the grader. Replaying the committed report with `npm run semantic:report` requires neither models nor credentials. For a local replay of selected messages, run `OFFLINE=1 node experiments/semantic/audit.mjs` with the model cached. The audit lists omitted scenario facts, including deliberate distractors. It checks the recorded selection mode and estimated length. It does not repeat generation.

The [36 synthetic English conversations](conversations.mjs) contain 18 exchanges each, with relevant details in both user and assistant messages. Cases 0–11 focus on paraphrases, 12–19 on corrections, 20–27 on linked facts, and 28–35 on missing information and safeguards. Each case runs in full, lightweight local and semantic modes with rotated order. Even IDs use Gemini 3.1 Flash-Lite and odd IDs use Gemini 3.5 Flash-Lite. This pairs modes within each conversation. The two models receive different cases, so their scores cannot establish which model is better. All modes retain the last user question. This experiment measures context handling with pinned answer models. Separate tests exercise verified fallback.

### Recorded results

The [recorded requests](../../reports/semantic.json) include 108 completed answers and nine failed calls. Semantic retrieval used **24.1% fewer input tokens than full history** and 16.5% fewer than the lightweight selector. It retained full history on half the cases. The median successful request was slower. The median retrieval time on the 18 compressed semantic requests was 93 ms. Provider latency also varied between calls.

| Mode | Exact matches | Paraphrases | Linked facts | Shortened | Input tokens | Median request | Successful calls USD | All debits USD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Full | 30/36 | 9/12 | 8/8 | 0 | 24,710 | 5.07 s | 0.006908 | 0.013146 |
| Local | 29/36 | 9/12 | 7/8 | 7 | 22,486 | 4.90 s | 0.006268 | 0.011253 |
| Semantic | 30/36 | 10/12 | 7/8 | 18 | 18,766 | 5.93 s | 0.005294 | 0.008574 |

Input tokens and median time cover completed requests, including gateway processing and excluding retry waits. Seven HTTP 503 responses and two timeouts had no reported usage. Full, local and semantic modes respectively encountered four, three and two failed calls. All debits include conservative reservations for those calls. Dollar figures use configured rates and exclude local CPU costs. Unequal service failures affect the totals. The sample is too small for a general reliability or latency claim.

The exact-match grader ignores case and one trailing period. It scored “Rail” against “train” and “Southern” against “south” as misses in every mode. Accepting both variants in a secondary review raises the scores to 32, 31 and 32 respectively. The original grading and raw answers remain unchanged.

- On case 3 the lightweight selector dropped the power outage sentence. Semantic retrieval kept it and Gemini identified the lifts.
- On case 21 the lightweight selector lost the backup location. Semantic mode kept the full transcript because pruning would have saved too little. Gemini answered Dublin.
- On case 20 semantic mode retained the delegation from Kavya to Noor. Gemini still answered Kavya. Both other modes got Noor. On case 34 all modes used full history and returned the wrong identifier.

These examples show why retaining evidence and generating the right answer need separate checks. The audit replays the selector locally. It cannot attribute every difference in generated answers to retrieval.

## Adaptive context comparison

[Adaptive context](../../GATEWAY.md#choose-context-automatically) chooses among full history, lightweight matching and semantic retrieval. It makes no additional generation calls. The older `auto` option still pays for a summary when its estimated cost justifies one.

The [hard suite](hard.mjs) contains 40 synthetic English conversations of 24 exchanges. Four facts or distractors appear at separated positions and alternate between user and assistant messages. The remaining turns use operations notes. Cases 0–9 contain similar references, 10–19 use paraphrases, 20–29 test corrections and exceptions, 30–35 require linking three facts, and the last four have no supported answer. Each question runs through four context modes with the same pinned answer model. Even IDs use Gemini 3.1 Flash-Lite and odd IDs use Gemini 3.5 Flash-Lite. Each mode gets the same final question and one retained user turn. There are no generated summaries or manual hints. This tests context selection independently from choosing a model.

After installing the optional encoder as above, run these commands from the repository root. Only the live command needs `GEMINI_API_KEY`. The report reads committed receipts without loading the encoder.

```sh
npm run adaptive:report
OFFLINE=1 node experiments/semantic/evidence.mjs
OFFLINE=1 node --test experiments/semantic/check-context.mjs
OFFLINE=1 npm run adaptive:live
```

For a partial run, resume with `OFFLINE=1 node experiments/semantic/compare.mjs --hard adaptive.local.json`. The runner attempts each unanswered request up to three times per invocation. It stops a model worker after five consecutive failures. Successful HTTP answers are retained even when the grader rejects them. Inspect your own run with `node experiments/semantic/report.mjs adaptive.local.json` and replay selection locally with `OFFLINE=1 node experiments/semantic/audit.mjs adaptive.local.json`.

The [evidence check](evidence.mjs) replays selection locally and tests whether the original statements marked as necessary were kept. The annotations are used exclusively by the evaluator. The four unanswerable cases are excluded from that check. The audit separately lists any omitted scenario statements, including irrelevant distractors, and checks that replayed modes and estimated lengths match the recorded decisions. Neither check measures whether Gemini interpreted the retained information correctly.

### Adaptive results

**Semantic mode produced the most exact matches and used the fewest input tokens in this run.** Adaptive chose lightweight retrieval 9 times, semantic retrieval 14 times and full history 17 times. It used 29.7% fewer input tokens than full history but answered two fewer questions correctly. It remains opt-in.

| Requested mode | Exact matches | Shortened | Input tokens | Median latency | Successful calls USD | All debits USD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Full | 29/40 | 0 | 30,972 | 5.25 s | 0.008647 | 0.014073 |
| Lightweight | 30/40 | 29 | 18,681 | 5.56 s | 0.005316 | 0.021269 |
| Semantic | 31/40 | 35 | 16,816 | 4.01 s | 0.004792 | 0.018746 |
| Adaptive | 27/40 | 23 | 21,767 | 4.97 s | 0.006104 | 0.017334 |

The [160 answers and 26 failed calls](../../reports/adaptive.json) include 19 upstream 503s, one 429 and six timeouts. One case required resuming after exhausting three attempts. The final budget snapshot records the earlier debit in `previous`. All debits include conservative holds when usage was unavailable. Failed calls were unevenly distributed across full (3), lightweight (9), semantic (8) and adaptive (6). Adaptive consumed more budget than full after those holds. Costs use configured rates, exclude local CPU time and do not represent invoices. Input and median latency describe completed calls and exclude waits between retries. Exact matching ignores case and a trailing period.

**Evidence and generation differed.** In a separate offline replay of the 36 answerable cases, full and adaptive both kept every annotated supporting statement in 36 cases, semantic in 35 and lightweight in 32. Case 28 illustrates why this matters. The manager delegates upgrades to Priya when on leave. Both fixed selectors omitted the statement that the manager was currently on leave, yet Gemini returned Priya. Adaptive detected the delegation and retained the complete transcript.

Keeping every fact did not guarantee the answer. On case 20, adaptive and full both returned an outdated room. On case 36 every mode confused a receipt number with an invoice number. The replay found identical message arrays for adaptive and full on 17 cases. Three of these received different grades (23, 27 and 33). Adaptive and semantic had identical reconstructed inputs on 28 cases, with different grades on four. The small score differences combine retrieval behavior and generation variability. A single run per mode cannot establish a consistent winner.

## Learning from verified outcomes

The [trainer](train-context.mjs) uses the 76 older conversations in the semantic and adaptive experiments. It regrades archived HTTP 200 answers using the original answer keys, ignoring case and a trailing period. Each shortened answer is paired with the full answer for the same model and conversation. An abstention cannot count as a shortened answer. The [frozen snapshot](../../reports/context-training.json) contains 67 paired comparisons. One full answer can support both a local and a semantic comparison.

The test suite uses [32 new conversations](unseen.mjs) with 28 exchanges each. The training script checks the snapshot against the archived answers and rejects overlapping transcript hashes or identical normalized questions. Test labels are used only to grade answers. The held-out suite includes similar identifiers, paraphrases, linked facts, corrections, exceptions and unanswerable questions. Even IDs use Gemini 3.1 Flash-Lite and odd IDs use Gemini 3.5 Flash-Lite. Within a case the five modes share the same target and generation settings. The order rotates. The runner skips successful answers on resume regardless of grade, and verifies the frozen snapshot again after generation.

From a built checkout with the optional encoder installed and cached, use the following commands. The first command checks the split and regenerates the snapshot offline. The last command sends the synthetic conversations to Gemini and needs `GEMINI_API_KEY`.

```sh
npm run learned:verify
OFFLINE=1 node experiments/semantic/audit.mjs reports/learned.json
OFFLINE=1 npm run learned:live
```

To resume a partial run, use `OFFLINE=1 node experiments/semantic/compare.mjs --unseen learned.local.json`. Review the new file with `node experiments/semantic/report.mjs learned.local.json`. The audit compares reconstructed histories across modes and lists omitted scenario facts. Some of those facts are distractors. See [gateway configuration](../../GATEWAY.md#learn-a-context-preference-from-verified-outcomes) for online verifier integration.

### Held-out results

**The frozen learner did not improve on adaptive selection in the cases it changed.** On seven questions it replaced semantic retrieval with full history for Gemini 3.5 Flash-Lite. Both modes got the same six of those seven questions right. Input increased from 1,509 to 3,476 tokens on that subset. The veto came from a training group where semantic retrieval had lost one full-history success in 17 pairs despite a net gain of two correct answers. This illustrates the cost of a zero-regression policy.

| Mode | Exact matches | With two wording variants | Input tokens | Median latency | Successful calls USD | All debits USD |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Full | 28/32 | 28/32 | 15,835 | 2.33 s | 0.004489 | 0.004489 |
| Lightweight | 25/32 | 26/32 | 9,254 | 2.77 s | 0.002673 | 0.005435 |
| Semantic | 29/32 | 30/32 | 8,355 | 3.27 s | 0.002404 | 0.002404 |
| Adaptive | 28/32 | 30/32 | 10,066 | 2.55 s | 0.002902 | 0.005425 |
| Learned | 29/32 | 30/32 | 12,033 | 3.22 s | 0.003494 | 0.004901 |

The learner selected lightweight history six times, semantic history eight times and full history eighteen times. Replaying the selections reconstructed identical message arrays for learned and adaptive on 25 questions. The only grade difference on those inputs was case 11, where the grader expected “strawberries” and rejected “strawberry”. The secondary review accepts that variant and “Studio B” for “B” on case 27. The [recorded grades](../../reports/learned.json) and training data retain the original rules. Every mode guessed a city from an unrelated receipt in case 29 and inferred a competition date from a training day in case 31.

Input tokens and medians cover completed calls, excluding waits between retries. All debits include conservative holds for two 503s, two timeouts and one 429 with missing usage. The figures use configured prices and exclude local CPU and training costs. They are budget estimates. A single answer per mode on 32 synthetic cases does not establish production performance. Semantic used the fewest tokens at the best observed score. Use shadow mode and measure changes on your own held-out workload before activating learned selection.

## Balancing quality, cost and uncertainty

[Gateway setup and tradeoffs](../../GATEWAY.md#balance-quality-cost-and-uncertainty) · [Frozen evidence](../../reports/balanced-training.json) · [Raw run](../../reports/balanced.json)

The question here is how much history to send once a model has been selected. We froze both learners on the same 108 prior conversations from three earlier experiments. Balanced used five pairs minimum, a one standard deviation penalty, a 0.10 adjusted loss threshold and 2500 microdollars per additional correct answer. No holdout labels updated either learner.

We wrote 48 English conversations with 12, 21 or 32 earlier exchanges, placing facts on both sides of the chat. Cases include named references, paraphrases, chained facts, revisions, exceptions and missing information. Before generation we removed two repeated filler phrases that triggered widespread risk abstentions. The split rejects repeated normalized questions and identical transcripts. These synthetic examples share templates and exercise retrieval under controlled conditions. They cannot establish performance on customer traffic.

Each case pins one Gemini model across all six modes, alternating 3.1 and 3.5 Flash-Lite by case. Each model sees 24 different cases, so the breakdown cannot rank models. We hash each model and outgoing payload, verify it at dispatch and share a single generation for identical requests. This controls sampling noise on ties but does not measure run-to-run variability or compare end-to-end latency. We score exact short answers after trimming, lowercasing and removing one trailing period. The application supplies the expected answers. Manual histories and paid summaries require separate inputs or inference and are outside this comparison.

### Reproduce

Run from the repository root after building. The report works without credentials. Audit also rebuilds all decisions with the optional encoder described above. Set `OFFLINE=1` once its weights are cached. For a fresh paid run, supply `GEMINI_API_KEY` through the environment. The live command overwrites the local checkpoint. Resume an interrupted run with the final command instead.

```sh
npm run balanced:report
npm run balanced:audit
npm run balanced:live
node experiments/semantic/live-paired.mjs balanced.local.json && node experiments/semantic/paired-report.mjs balanced.local.json
```

The report shows balanced wins and losses against each baseline on the same cases. It uses a two-sided exact McNemar test with Bonferroni correction across five comparisons. For simultaneous 95% intervals on pass-rate differences, it subtracts opposite Clopper–Pearson bounds on win and loss probabilities, allocating 0.05 / 20 to each one-sided limit. These conservative intervals assume independent sampling from a common population. Treat them as descriptive here given the shared templates and deliberate case selection.

### Observed results

| Mode | Correct / 48 | Shortened | Input tokens | Successful calls USD | With retry reserves USD |
|---|---:|---:|---:|---:|---:|
| Full | 44 | 0 | 23,030 | 0.006519 | 0.012442 |
| Local | 37 | 29 | 14,454 | 0.004176 | 0.007595 |
| Semantic | 40 | 36 | 12,722 | 0.003685 | 0.010327 |
| Adaptive | 41 | 26 | 15,485 | 0.004444 | 0.009169 |
| Learned | 43 | 17 | 17,861 | 0.005158 | 0.013675 |
| Balanced | 41 | 17 | 17,852 | 0.005103 | 0.008782 |

The 288 decisions required 94 distinct successes and eight failed attempts with unknown usage. The gateway debited $0.021316 including conservative charges for those failures. Each row assigns shared calls to that mode. Do not sum the rows. Costs use configured prices and reported tokens, exclude local compute and do not represent an invoice. Which requests hit transient errors can dominate the last column.

Balanced matched adaptive on every verdict and spent 14.8% more on successful calls. Against learned it won zero and lost two (−4.17 percentage points, simultaneous interval −19.39 to +11.58). Against full it won zero and lost three (−6.25 points, −22.58 to +11.18). Every adjusted p-value was 1. This sample cannot establish equivalence. Keep balanced in shadow for this workload.

Review zero-based cases 17, 19 and 32. Balanced lost the road obstruction, picked the wrong harvest month and answered with the shed roof instead of the event venue roof. All modes missed cases 25, 31, 44 and 46. Even full history failed to distinguish birthplace from childhood residence. Correct retrieval alone cannot guarantee a correct answer.

### Rollout check

Run `npm run balanced:report -- --gate` to enforce the [example rollout criteria](../../GATEWAY.md#check-a-candidate-before-rollout). The checked-in run intentionally exits 2. Balanced failed 3 of the 44 baseline successes. The one-sided 95% upper bound is 16.69%, above the example 5% threshold. Observed savings including retry reserves were 29.42%. This post-run illustration on synthetic cases demonstrates the check. Set thresholds in advance and collect fresh independent data for an actual rollout.

## Linked evidence and missing information

[Gateway usage](../../GATEWAY.md#follow-linked-evidence-in-closed-book-qa) · [Scenarios and supporting facts](chains.mjs) · [Main receipts](../../reports/evidence.json) · [Prompt control](../../reports/extract.json)

The question is whether shortening a conversation loses an intermediate fact or encourages a guess when the requested relationship is absent. The 40 synthetic English conversations have 20, 27 or 34 earlier exchanges. Facts appear on both sides of the conversation and in varying order. We reused background sentences from the previous evaluation. We checked normalized questions and transcript hashes against 156 previous cases. The learned and balanced baselines use the same frozen 108-case snapshot as before.

| Zero-based cases | What makes them hard |
|---|---|
| 0–9 | Follow a four-fact chain past a competing answer |
| 10–19 | Connect paraphrases to a chain of two or three notes |
| 20–29 | Recognize insufficient information and answer UNKNOWN |
| 30–39 | Resolve revisions, exceptions, similar names and near-matching IDs |

We alternated Gemini 3.1 Flash-Lite and 3.5 Flash-Lite across cases, pinning the same model, temperature zero and 64-token output limit within each case. The gateway used the local MiniLM encoder and retained one recent turn. The application supplied no required phrases. Each distinct outgoing model and body received one successful generation shared across matching modes. The report counts charges once per mode using that request. Identical histories do not provide independent evidence, and timing differences between providers cannot be inferred from these grouped calls.

We added an exploratory control during the run. It uses `context.grounding: false` (labeled `extract` in the report) to isolate the effect of the instruction added to compressed requests. Replay checks that both variants select identical turns. Only the 25 changed prompts needed separate generation. All 15 full-history fallbacks reuse the original answer.

The offline audit checks exact presence of the labeled supporting notes, independent of the LLM verdict. Each of the 30 answerable cases requires every labeled fact. Missing-information cases have no complete support set and are excluded from this measure. A correct guess can score well on answer accuracy even if its source was dropped.

### Reproduce the comparison

Run `npm run evidence:report` from a built checkout to verify receipts and recompute answer scores without a key. Run `OFFLINE=1 npm run evidence:audit` after caching the pinned encoder described above to rebuild every provider payload and check supporting facts. Run `npm run evidence:live` with `GEMINI_API_KEY` for a fresh provider run. A fresh run overwrites local checkpoints. To resume a stage with an existing checkpoint, run the corresponding command below.

```sh
node experiments/semantic/live-paired.mjs --evidence evidence.local.json
node experiments/semantic/live-paired.mjs --control extract.local.json
node experiments/semantic/paired-report.mjs evidence.local.json --control extract.local.json --replay
```

Use `npm run evidence:report -- --gate` for the illustrative full-history rollout check. It includes retry reserves in spend. With at most 40 baseline successes even a perfect candidate cannot clear the default 5% upper regression limit at 95% confidence.

### Linked evidence results

| Mode | Correct / 40 | Chains / 10 | Paraphrases / 10 | Missing / 10 | Distractors / 10 | Complete support / 30 | Shortened | Input tokens | Successful USD | With retry reserves USD |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Full | 29 | 7 | 8 | 6 | 8 | 30 | 0 | 23,067 | 0.006476 | 0.014876 |
| Local | 24 | 6 | 6 | 6 | 6 | 16 | 35 | 11,745 | 0.003312 | 0.008466 |
| Semantic | 28 | 7 | 8 | 6 | 7 | 24 | 36 | 14,093 | 0.004013 | 0.010169 |
| Adaptive | 27 | 7 | 8 | 6 | 6 | 26 | 16 | 18,670 | 0.005285 | 0.008874 |
| Learned | 28 | 7 | 8 | 6 | 7 | 27 | 10 | 20,224 | 0.005750 | 0.009339 |
| Balanced | 27 | 7 | 8 | 6 | 6 | 26 | 14 | 19,420 | 0.005487 | 0.010717 |
| Evidence | 31 | 8 | 8 | 7 | 8 | 30 | 25 | 12,718 | 0.003630 | 0.011056 |
| Extract control | 31 | 8 | 8 | 7 | 8 | 30 | 25 | 11,693 | 0.003349 | 0.009809 |

The 320 policy decisions used 141 successful generations and 16 unsuccessful attempts. Gateway debits totaled $0.033094 including conservative charges for unknown usage. Costs use configured token prices, exclude local encoding and are estimates. Retries were affected by provider availability. The extract control saved 48.3% of successful generation cost relative to full history and 34.1% including retry reserves. The reminder did not change any pass/fail verdict. Test extraction with the original system prompt first.

The strict grader lowercases, trims and removes a trailing period. After observing a singular weekday answer, we also evaluated a post-hoc rule allowing singular and plural weekdays. It raised full to 30, semantic to 29 and both evidence variants to 32. The other four counts were unchanged. All primary statistics use strict grades.

Evidence improved cases 5, 18 and 25 over full history. In case 18 it distinguished the lens repair city from its manufacturing location. In case 15 it abstained despite retaining the printer's accepted currency, losing a previously correct answer. In cases 21, 22 and 26 both variants still guessed from an unrelated person's lesson, a lessor's address or a different bicycle. Preserving facts does not establish that a requested relationship exists.

The observed +5 percentage points over full history have a conservative simultaneous 95% interval of −18.95 to +27.42 points across seven paired comparisons. The two-sided exact McNemar p-value versus full is 0.625. No corrected comparison is significant. One of 29 full-history successes regressed, giving a one-sided upper regression bound of 15.34%. The 5% rollout gate therefore blocks promotion. These deliberately constructed tasks and shared templates limit generalization. Use a new independent sample before changing defaults.
