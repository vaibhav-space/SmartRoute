/**
 * Decision-snapshot regression net.
 *
 * The other test files assert properties; this one pins outcomes. It routes a
 * fixed corpus — 22 prompts spanning every task type the classifier can emit,
 * crossed with 4 profiles and a rotation of tool/vision/structured-output
 * shapes — against frozen pricing and a frozen clock, and compares the
 * complete decisions against decisions.snapshot.json.
 *
 * Two kinds of change hit this file, and they should feel different:
 *
 *  - A refactor must leave the snapshot byte-identical. If this test fails on
 *    a change you believed was behavior-preserving, it was not.
 *  - A deliberate routing change (config tweak, scoring change, model EOL)
 *    must regenerate the snapshot: `UPDATE_DECISION_SNAPSHOT=1 npx vitest run
 *    decisions.snapshot.test.ts`. The resulting JSON diff in review is the
 *    change's decision-level footprint — reviewers see which requests moved,
 *    not just which weights did.
 *
 * Full decisions are pinned deliberately — reasoning strings included, since
 * host applications assert on their wording. Costs are deterministic
 * because pricing and `now` are frozen. The one omission is `tierConfigs`:
 * it echoes the config for every row, so pinning it would turn any one-tier
 * config edit into an 88-row diff, and the selected chain is already pinned
 * through `candidates`.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DEFAULT_MODEL_CAPABILITIES } from "./model-capabilities.js";
import { DEFAULT_ROUTING_CONFIG } from "./config.js";
import { route } from "./index.js";

const SNAPSHOT_PATH = new URL("./decisions.snapshot.json", import.meta.url);

// Deterministic, deliberately varied prices, derived from the model NAME so
// that adding or removing an unrelated catalog entry cannot shift every other
// model's synthetic price (index-derived prices did exactly that, burying a
// one-chain config change under a snapshot-wide cost diff). The anchor keeps
// real pricing so savings figures stay meaningful.
function nameHash(model: string): number {
  let hash = 0;
  for (let i = 0; i < model.length; i++) hash = (hash * 31 + model.charCodeAt(i)) >>> 0;
  return hash;
}
const PRICING = new Map(
  Object.keys(DEFAULT_MODEL_CAPABILITIES).map((model) => [
    model,
    {
      inputPrice: 0.1 + (nameHash(model) % 7) * 0.7,
      outputPrice: 0.4 + (nameHash(model) % 5) * 2.1,
    },
  ]),
);
PRICING.set("anthropic/claude-opus-4.7", { inputPrice: 5, outputPrice: 25 });

const NOW = new Date("2026-12-12T00:00:00Z");

const PROMPTS: readonly string[] = [
  "What is the boiling point of water at sea level?",
  "hey",
  "Compare HTTP/2 multiplexing with HTTP/3 QUIC in one short paragraph.",
  "Write a TypeScript function that validates an email address and returns a boolean.",
  "Prove that the square root of 2 is irrational, step by step.",
  "Convert this class component to a React functional component:\n```jsx\nclass Card extends React.Component { render() { return <section/> } }\n```",
  "Cancel reservation R-108 and book the earliest morning train to Boston.",
  "Check the current forecast in Seattle, London, and Singapore.",
  "请用三句话以内概括这份季度报告的核心结论。",
  "设计一个高并发秒杀系统的限流与降级方案，包含Redis原子操作伪代码。",
  "debug: ReferenceError: sessionToken is not defined at AuthMiddleware.verify",
  "Summarize the following service-level agreement and list all uptime guarantees: " + "service availability ".repeat(400),
  "Which of the following is NOT a valid HTTP method? (a) GET (b) POST (c) FETCH (d) DELETE. Answer with the letter only.",
  "Solve for x: 2x^2 - 10x + 12 = 0. Show each step.",
  "Extract all invoice numbers and due dates from this text as JSON: Invoice #INV-402 due 2026-12-30.",
  "rm -rf dist/ && npm run build, then inspect the generated bundle sizes",
  "Investigate why API latency spiked after the latest schema migration. Check connection pool metrics, slow query logs, and Redis hit rates.",
  "Write a short haiku about winter snow.",
  "Translate 'the deployment succeeded without any downtime' into Spanish, German, and Japanese.",
  "Plan a 5-day engineering offsite in Lisbon with a daily per-person budget of $200, including one team workshop day.",
  "Design a distributed job queue with at-least-once delivery, dead-letter queues, exponential backoff, idempotency keys, and worker autoscaling.",
  "Analyze this full service trace and identify the root cause: " +
    "10:02 worker-3 timeout; 10:03 retry queue depth 420; ".repeat(1200),
];

// Rotated by prompt index so every profile sees every request shape.
const SHAPES: readonly Partial<Parameters<typeof route>[3]>[] = [
  {},
  {
    hasTools: true,
    requiresTools: true,
    toolCount: 4,
    toolNames: ["cancel_order", "book_flight", "search_flights", "get_user"],
  },
  { hasVision: true },
  { requiresStructuredOutput: true, modelCapabilities: Object.fromEntries(Object.entries(DEFAULT_MODEL_CAPABILITIES).map(([id,m]) => [id, {...m, supportsStructuredOutput: m.supportsTools}])) },
  {
    hasTools: true,
    requiresTools: false,
    toolCount: 12,
    toolNames: ["read_file", "write_file", "run_shell", "search_code"],
  },
];

const PROFILES = [undefined, "eco", "auto", "premium"] as const;

function routeCorpus(): unknown[] {
  const decisions: unknown[] = [];
  for (const profile of PROFILES) {
    for (let i = 0; i < PROMPTS.length; i++) {
      const decision = route(
        PROMPTS[i],
        i % 3 === 0 ? "You are a helpful assistant." : undefined,
        256 + (i % 4) * 1024,
        {
          config: DEFAULT_ROUTING_CONFIG,
          modelPricing: PRICING,
          routingProfile: profile,
          now: NOW,
          ...SHAPES[i % SHAPES.length],
        },
      );
      const { tierConfigs: _omitted, ...pinned } = decision;
      decisions.push({ prompt: i, profile: profile ?? "default", ...pinned });
    }
  }
  return decisions;
}

describe("decision snapshot", () => {
  it("routes the frozen corpus exactly as the committed snapshot records", () => {
    const actual = JSON.stringify(routeCorpus(), null, 1) + "\n";
    if (process.env.UPDATE_DECISION_SNAPSHOT) {
      writeFileSync(SNAPSHOT_PATH, actual);
      return;
    }
    const expected = readFileSync(SNAPSHOT_PATH, "utf8");
    expect(actual).toBe(expected);
  });
});
