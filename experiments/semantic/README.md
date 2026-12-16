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
