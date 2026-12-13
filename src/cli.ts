#!/usr/bin/env node
/**
 * SmartRoute CLI — Dry-Run Model Selection & Decision Inspector
 *
 * Usage:
 *   npx smartroute "Explain Raft consensus"
 *   npx smartroute "Cancel order B-42" --tools --requires-tools --profile auto
 *   echo "Prove sqrt(2) is irrational" | npx smartroute --profile eco --json
 */

import { readFileSync } from "node:fs";
import { DEFAULT_MODEL_CAPABILITIES } from "./model-capabilities.js";
import { DEFAULT_ROUTING_CONFIG } from "./config.js";
import { tryRoute } from "./index.js";

const DEFAULT_CLI_PRICING: Record<string, { inputPrice: number; outputPrice: number }> = {
  "nvidia/nemotron-3.5-lightning": { inputPrice: 0, outputPrice: 0 },
  "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning": { inputPrice: 0, outputPrice: 0 },
  "google/gemini-2.5-flash-lite": { inputPrice: 0.1, outputPrice: 0.4 },
  "google/gemini-3.5-flash-lite": { inputPrice: 0.3, outputPrice: 2.5 },
  "google/gemini-3.6-flash": { inputPrice: 0.75, outputPrice: 3.75 },
  "google/gemini-3.1-pro": { inputPrice: 2.0, outputPrice: 12.0 },
  "deepseek/deepseek-chat": { inputPrice: 0.14, outputPrice: 0.28 },
  "deepseek/deepseek-reasoner": { inputPrice: 0.14, outputPrice: 0.28 },
  "deepseek/deepseek-v4-pro": { inputPrice: 1.32, outputPrice: 3.96 },
  "openai/gpt-4o-mini": { inputPrice: 0.15, outputPrice: 0.6 },
  "openai/gpt-5.6-luna": { inputPrice: 0.2, outputPrice: 1.2 },
  "openai/gpt-5.3-codex": { inputPrice: 1.75, outputPrice: 14.0 },
  "anthropic/claude-haiku-5.5": { inputPrice: 0.1, outputPrice: 0.5 },
  "anthropic/claude-sonnet-5": { inputPrice: 2.0, outputPrice: 10.0 },
  "anthropic/claude-sonnet-5.5": { inputPrice: 2.0, outputPrice: 10.0 },
  "anthropic/claude-opus-5.5": { inputPrice: 4.0, outputPrice: 20.0 },
};

function buildDefaultPricing(): Map<string, { inputPrice: number; outputPrice: number }> {
  const map = new Map<string, { inputPrice: number; outputPrice: number }>();
  for (const modelId of Object.keys(DEFAULT_MODEL_CAPABILITIES)) {
    map.set(modelId, DEFAULT_CLI_PRICING[modelId] ?? { inputPrice: 1.0, outputPrice: 3.0 });
  }
  return map;
}

function printHelp(): void {
  console.log(`SmartRoute CLI — Deterministic LLM routing inspector

Usage:
  smartroute [options] <prompt>
  echo "<prompt>" | smartroute [options]

Options:
  --profile <eco|auto|premium>  Routing profile (default: auto)
  --tools                       Tools are attached to the request
  --requires-tools              Turn requires tool calling
  --vision                      Request includes image input
  --structured                  Require verified structured output
  --schema-model <id>           Mark a known model as verified for this run (repeatable)
  --max-tokens <n>              Max output tokens (default: 1024)
  --json                        Output full RoutingDecision as JSON
  -h, --help                    Show this help message`);
}

function main(): void {
  const args = process.argv.slice(2);
  let profile: "eco" | "auto" | "premium" = "auto";
  let hasTools = false;
  let requiresTools = false;
  const verified: string[] = [];
  let hasVision = false;
  let requiresStructuredOutput = false;
  let maxOutputTokens = 1024;
  let jsonOutput = false;
  const positional: string[] = [];

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "-h" || arg === "--help") {
      printHelp();
      return;
    } else if (arg === "--profile") {
      const next = args[++i];
      if (next === "eco" || next === "auto" || next === "premium") {
        profile = next;
      } else {
        console.error(`Invalid --profile "${next ?? ""}". Expected eco, auto, or premium.`);
        process.exit(1);
      }
    } else if (arg === "--tools") {
      hasTools = true;
    } else if (arg === "--requires-tools") {
      hasTools = true;
      requiresTools = true;
    } else if (arg === "--vision") {
      hasVision = true;
    } else if (arg === "--schema-model") {
      const id = args[++i];
      if (!id || !Object.hasOwn(DEFAULT_MODEL_CAPABILITIES, id)) {
        console.error("Expected a model ID in the bundled catalog.");
        process.exit(1);
      }
      verified.push(id);
    } else if (arg === "--structured") {
      requiresStructuredOutput = true;
    } else if (arg === "--max-tokens") {
      const n = Number(args[++i]);
      if (!Number.isSafeInteger(n) || n <= 0) {
        console.error("Invalid --max-tokens value.");
        process.exit(1);
      }
      maxOutputTokens = Math.floor(n);
    } else if (arg === "--json") {
      jsonOutput = true;
    } else {
      positional.push(arg);
    }
  }

  let prompt = positional.join(" ").trim();
  if (!prompt && !process.stdin.isTTY) {
    prompt = readFileSync(0, "utf8").trim();
  }

  if (!prompt) {
    printHelp();
    process.exit(1);
  }

  const startNs = process.hrtime.bigint();
  const result = tryRoute(prompt, undefined, maxOutputTokens, {
    config: DEFAULT_ROUTING_CONFIG,
    modelPricing: buildDefaultPricing(),
    modelCapabilities: Object.fromEntries(
      verified.map((id) => [id, { ...DEFAULT_MODEL_CAPABILITIES[id], supportsStructuredOutput: true }]),
    ),
    routingProfile: profile,
    hasTools,
    requiresTools,
    hasVision,
    requiresStructuredOutput,
  });
  if (!result.ok) {
    console.error(
      jsonOutput
        ? JSON.stringify(result)
        : result.code + ": " + [...new Set(Object.values(result.rejected))].join(", "),
    );
    process.exitCode = 2;
    return;
  }
  const decision = result.decision;
  const elapsedMs = Number(process.hrtime.bigint() - startNs) / 1_000_000;

  if (jsonOutput) {
    const { tierConfigs: _omit, ...summary } = decision;
    console.log(JSON.stringify({ ...summary, elapsedMs: Number(elapsedMs.toFixed(3)) }, null, 2));
    return;
  }

  console.log(`Model:      ${decision.model}`);
  console.log(`Tier:       ${decision.tier} (${decision.profile ?? profile})`);
  console.log(`Task Type:  ${decision.taskType ?? "unknown"}`);
  console.log(`Confidence: ${decision.confidence.toFixed(2)}`);
  console.log(`Latency:    ${elapsedMs.toFixed(3)} ms`);
  console.log(`Fallbacks:  ${(decision.candidates ?? []).slice(1, 5).join(" -> ") || "none"}`);
  console.log(`Reasoning:  ${decision.reasoning}`);
}

main();
