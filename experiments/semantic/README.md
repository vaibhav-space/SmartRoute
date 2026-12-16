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
