# SmartRoute engineering and portfolio plan

## The question the demo should answer

Can a team switch routing policies for a tool-using AI assistant, spend less per successful task, and still meet its quality and reliability targets during an outage?

Build **policy replay and failure testing for AI agents**. Give a developer one command to compare policies over the same tasks, inspect regressions, then reproduce an outage locally. Keep the TypeScript decision engine dependency-free. Put network calls, telemetry and storage in an optional runner. Target one workload first, a support assistant with synthetic orders, read-only tools and schema-checked responses.

## Audit at 1c03a44

- Local npm run check passed type checking, 229 tests in 15 files and the build. CI also checks committed dist on Node 20. Remote CI was not verified.
- One run of node scripts/bench-route.mjs on Apple M5, Node 26.4.0, measured warm p50 0.033 ms and p99 0.090 ms across 17,600 decisions. Median first decision was 25.453 ms. The 88-case suite uses synthetic prices and no inference. It measures selection overhead only. Qualify the README headline and publish the environment with each result.
- Both strategies returned google/gemini-3.5-flash-lite during total outage and on a request for 1,000,000 output tokens. Its recorded maximum is 65,536. See src/strategy.ts around line 96 and src/portfolio.ts around 1074. The existing behavior favors availability, contrary to the README guarantee.
- src/portfolio.ts around 930 admits missing metadata and treats tool support as structured-output support. A model can support tools without enforcing a JSON schema. Track these independently, including unknown values.
- src/types.ts declares shadow configuration. No execution path reads it. src/circuit-breaker.ts permits concurrent half-open callers. A host needs an atomic probe reservation. Response checks and spiral detection need an end-to-end test showing whether escalation helps.
- Verify that [LICENSE](LICENSE) (MIT, `Vaibhav`) is included in the repository and in the published package tarball.

### Reproduce the two failures

Run after npm run build from the package root.

```sh
node --input-type=module <<'JS'
import { route, DEFAULT_ROUTING_CONFIG as config,
  DEFAULT_MODEL_CAPABILITIES as caps } from './dist/index.js'
for (const strategy of ['rules', 'portfolio']) {
  for (const outage of [true, false]) {
    const result = route('Describe this image', undefined, outage ? 512 : 1_000_000, {
      config: { ...config, strategy }, modelPricing: new Map(), hasVision: true,
      unavailableModels: outage ? Object.keys(caps) : []
    })
    console.log({ strategy, outage, selected: result.model, limits: caps[result.model] })
  }
}
JS
```

## Design references from public projects

These are design references from public repositories. No comparative performance claims have been tested.

| Project | Relevant capability | SmartRoute decision |
|---|---|---|
| [RouteLLM](https://github.com/lm-sys/RouteLLM) | Evaluating strong versus weak model selection | Plot quality versus cost as a threshold changes. |
| [vLLM Semantic Router](https://github.com/vllm-project/semantic-router) | Task-specific preferences and graded routing recipes | Let users replay a versioned policy on their own graded tasks. |
| [Aurelio Semantic Router](https://github.com/aurelio-labs/semantic-router) | Embedding-based matching against example utterances | Test paraphrases against rules before adding an optional encoder. |
| [LiteLLM](https://github.com/BerriAI/litellm) | Provider abstraction and proxy benchmarks | Support one compatible endpoint and report throughput separately from routing latency. |
| [Portkey Gateway](https://github.com/Portkey-AI/gateway) | Retries and fallbacks | Make retry bounds, deadlines and duplicate execution observable under faults. |
| [TensorZero](https://github.com/tensorzero/tensorzero) | Inference feedback, evaluation and experiments | Join decisions to outcomes and expose paired regressions. |

SmartRoute maintains its own dependency-free deterministic filtering, ranking, and agent routing profiles under [vaibhav-space/SmartRoute](https://github.com/vaibhav-space/SmartRoute).

## Release evidence for 0.5.0

[SQL replay](SQL_REPLAY.md) adds a verified cascade, a fixed budget, 36 recorded Gemini answers and a live execution path. The [walkthrough](showcase/smartroute.mp4) covers the recovery, abstention and false acceptance. See the replay for observed costs, latency and the limits of the small sample.

Next, freeze a second suite of independently authored SQL tasks before measuring a coverage check for empty samples. Compare the original gate and the new gate on the same paired answers. Report abstentions and false acceptances alongside spend. Keep the SQL and support results separate.

## Historical launch status for 0.4.0

The core fixes, generated tests, replay CLI, adaptive selection, local gateway, failure demo and interactive reports are implemented. See [the runbook](README.md) and [evaluation limits](EVALUATION.md). The audit above describes the starting revision.

**Before a public performance claim** expand the independent prompt families, collect complete comparisons, run a frozen baseline, measure retry costs and outcomes, and evaluate spiral and contract-retry ablations. The pilot missed the proposed quality target. Keep adaptive selection opt-in.

**Before public distribution** verify the Docker build and hosted CI, review package ownership, record the walkthrough, and approve release copy. No release, announcement or application is automatic.

## Acceptance criteria and follow-up

The sections below retain the original acceptance criteria. Release decisions depend on evidence and reproducibility.

### 1. Make routing guarantees testable

1. Record provenance and baseline results. Add failing regressions for the two examples above before changing behavior.
2. Centralize eligibility for both strategies and every fallback. Add a typed tryRoute result with selected or no_eligible_model, per-model rejection reasons and catalog version. Keep route returning a decision on success and throw a documented typed error on exhaustion in a versioned release. Document migration for existing callers.
3. Require explicit schema support when requested. Treat missing required metadata as unverified. Separate the host's allowed model IDs from its price map. Reject unknown cost under a hard spend cap.
4. Add seeded generated tests over outages, missing fields, token limits, promotions and profiles. Compare against an independent eligibility oracle. Include a valid surviving model to catch over-rejection.

**Exit gate** — zero invalid primaries or fallbacks in 10,000 generated cases, all four reproductions return no eligible model, known-good requests still route. Explain every changed snapshot. Run npm run check and npm pack --dry-run.

### 2. Build the replay CLI

- Start with 30 hand-checked fixtures. Expand to 200 tasks across extraction, tool selection and arguments, multi-step lookup, ambiguous requests and paraphrases. Split by scenario family before tuning. Keep a held-out set. Use exact validators for IDs, fields, arguments and expected final state.
- Store versioned JSONL with task ID, policy and catalog hashes, model revision, attempt sequence, usage, prices, durations, validator result and failure code. Keep raw customer prompts out by default. Use synthetic public fixtures.
- For a measured comparison collect answers from each candidate on each task under the same settings, with a preflight cost estimate and hard run cap. Start with three models. Keep mock fixtures and measured runs separate. A log of only the winning model cannot establish how the others would have performed. Mark missing outcomes unknown and report coverage. For multi-turn paths, rerun the sandbox when prior answers change later inputs.
- Compare cheapest eligible, fixed strong model, baseline, current portfolio and proposed policy. Apply the same constraints for ranking comparisons and separately report native constraint violations. Implement deterministic shadow sampling by request ID. Shadow selection alone incurs no additional inference.
- Produce a Markdown report and JSON with pass rate, total spend including failures and retries, cost per success, abstentions, fallback rate, p50/p95 end-to-end latency and paired wins/losses by task. Count unanswered tasks in the denominator. Show paired bootstrap intervals by scenario family. Report insufficient evidence when intervals are wide.

**Exit gate** — proposed command `smartroute replay fixtures/support.jsonl --compare policies/ --report report.md` runs offline with identical results on repeated runs. A reviewer can inspect every regression. CI catches a deliberately broken policy.

### 3. Exercise real backend failures

Build an optional Node HTTP runner with one OpenAI-compatible chat endpoint, a deterministic mock upstream and a Docker quick start. Use the same runner for measured trials. Start non-streaming. Pass cancellation through, enforce one overall deadline and a maximum of two attempts. Respect Retry-After within the deadline. Retry transient failures only. Never replay side-effecting tools after ambiguous completion. Treat policy refusals as terminal.

Add a single half-open probe lease per model per process with expiry. Trace request → decision → attempt → validation using OpenTelemetry. Expose low-cardinality counters and latency histograms. Redact credentials and prompt bodies. Document single-process limits.

**Exit gate** — simulate 429, timeout, malformed JSON, a total outage, recovery and client disconnect. Show one probe under 100 concurrent callers, bounded attempts, no duplicate tool execution and a typed 503 on exhaustion. Publish load-test hardware, concurrency, error rate and p95/p99. Separate mock service measurements from live provider latency.

### 4. Prove a policy improvement

Use training outcomes to estimate pass rates per model and task with smoothing for sparse samples. Choose the lowest expected cost that meets a quality floor and deadline, retaining hard constraints. Fall back to the frozen policy for insufficient data. Compare with simple rules and run ablations for spiral escalation and contract retries. Never tune on held-out failures.

**Proposed target, not a result** — 15% lower cost per successful task versus the strong baseline with at most a two percentage point pass-rate loss. Report paired uncertainty and compare to the existing portfolio too. A small pilot may be underpowered for a two-point claim. Expand independent scenarios or publish the uncertainty. Keep the simpler policy if the new one loses.

### 5. Package and launch

- Build a static report viewer from replay JSON. Show cost versus pass rate, a policy diff and a clickable trace. Include one failure where the cheaper choice loses.
- Record a 90-second demo. Start with a support request, reveal why the cheapest model was excluded, disconnect the primary, show recovery, then compare the run with the baseline. Finish with the command to reproduce it without keys.
- Ship a clean-install smoke test, release notes, architecture diagram, benchmark methodology, limitations, references and a short incident write-up on the all-unavailable bug. Verify npm name availability and GitHub CI before release.
- For AI engineering applications, lead with the held-out evaluation and trade-offs. For backend roles, lead with fault injection, concurrency and tail latency. Link each resume claim to a tagged report or test. Publish a technical post with the demo and one surprising regression, then use it in tailored applications.

Defer distributed state, a provider marketplace, billing, Kubernetes and a large dashboard until the single-process demo and measured comparison are credible.
