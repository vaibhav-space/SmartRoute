# Replaying the Gemini support pilot

Run `npm run demo` to regenerate both reports from the same 81 recorded responses. The [generator](lab/workload.mjs) uses five templates for extraction, tracking, ambiguity, discount arithmetic and refund eligibility. Action names and arguments are text JSON. No external orders are accessed. The generator assigns alternating five-task batches to train or test before collecting results. Values change, but templates repeat. Generalization to new tasks remains untested.

## Measurement

The [collector](lab/collect.mjs) calls Gemini generateContent with temperature 0, minimal thinking, JSON output and a 128-token cap. Matching uses exact parsed object equality, including field types and extra keys. Timings include network and body parsing. Each successful observation is recorded once. Collection resumed after HTTP 429 responses. A preliminary 2.5 Flash-Lite request returned 404, so 3.5 Flash-Lite replaced it. Earlier observations retain the original catalog hash. Prices of the retained models stayed fixed.

The [Google list prices](https://ai.google.dev/gemini-api/docs/pricing) used per million text input/output tokens were $0.25/$1.50 for 3.1 Flash-Lite, $0.30/$2.50 for 3.5 Flash-Lite and $0.50/$3 for 3 Flash Preview. Output includes total tokens minus prompt tokens. These are estimates before free quotas, discounts or credits. Replay counts failed answers in total spend. Collection retries and missing responses are excluded. Replay models one attempt per task. It cannot measure live retry savings or provider availability.

The three-model analysis uses only tasks with all three responses. Nine missing preview answers exclude nine tasks. A separate matched two-model report uses all 30 tasks. Never pool the two results. Windows are short, model order was fixed, and p95 with only 10 or 15 samples is the maximum. Confidence intervals are suppressed below five evaluation batches. Larger runs report exploratory paired batch bootstrap differences in JSON. The shared templates limit independence.

## Policy

Economy and Premium pick the first and last model in increasing list-price order. Portfolio uses the local engine with all tiers restricted to the same three or two model IDs. Adaptive uses a host-supplied task category, a feature available at dispatch. It estimates pass probability as (passes + 1) / (samples + 2) for each training category and model. It minimizes training mean cost divided by that probability above the selected floor, otherwise choosing the highest estimate with cost as tie-breaker. Below two samples per model it skips that estimate. Without estimates it uses Portfolio. At 2–3 samples per category an 80% floor is often unreachable. Changing the floor in the viewer explores alternatives on the same test set. Do not select a winner there and claim independent validation.

## Reproduction and privacy

For fresh observations set GEMINI_API_KEY outside the repo, then run `node lab/collect.mjs 30`. This can incur charges. It writes fixtures/trial.local.jsonl and skips existing model/task pairs on resume. The collector rejects plans estimated above $0.10 using 512 input tokens and the output cap per call. This preflight estimate is not a billing limit. Change the capture path with SMARTROUTE_CAPTURE. Keep the original public fixture unchanged.

Replay trusts local input as data and embeds the prompts and answers in the generated report. Use synthetic or redacted records. Each JSONL row needs id, family, split, kind, prompt, expected, model, answer, ms, usd and source. Model names must match the price table. Replay rejects duplicate observations and cross-split families. One response from a winning model cannot stand in for unobserved alternatives.

## Reliability

The previous version restored an exhausted chain. Both built-in strategies now reject it before ranking. A 10,000-case deterministic oracle checks valid survivors as well as invalid candidates. The gateway has separate HTTP tests for cancellation, malformed output, terminal refusals, saturation, deadlines and outages. The [load run](reports/load.json) sends 1,000 loopback requests at concurrency 10 with a fixed primary returning 429. Its three rejected attempts recovered through fallback before the breaker excluded the primary. This measures the local HTTP path with an in-process mock. It excludes provider latency. Reproduce with `npm run load` and measure the selector alone with `node scripts/bench-route.mjs`.
