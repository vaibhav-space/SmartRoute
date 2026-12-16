import { missingEvidence } from "./evidence.mjs";
import { contextRequest, contextPlan, materialize } from "./context.mjs";
import { profile } from "./profile.mjs";
import { learn, feedback } from "./outcomes.mjs";
import { LedgerUnavailable } from "./shared.mjs";
import { applyBudget } from "./accounts.mjs";
import { relay, mockStream } from "./stream.mjs";
import { validMessages, validTools, validOutput } from "./tools.mjs";
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import { CircuitBreaker, classifyResponseFailure } from "../dist/index.js";
import { models, task, grade } from "./workload.mjs";
import { readFileSync } from "node:fs";

import { defaults, plan, providers } from "./targets.mjs";
import { fit } from "./policy.mjs";

const hex = (n) => randomBytes(n).toString("hex");
const nanos = () => String(BigInt(Date.now()) * 1000000n);
function retryAfter(value) {
  if (!value) return 0;
  return (
    Math.max(0, Number.isFinite(+value) ? Number(value) * 1000 : Date.parse(value) - Date.now()) || 0
  );
}
async function verdict(check, context) {
  const { signal } = context;
  signal.throwIfAborted();
  let abort;
  const cancelled = new Promise((_, reject) => {
    abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, { once: true });
  });
  try {
    return await Promise.race([cancelled, check(context)]);
  } finally {
    signal.removeEventListener("abort", abort);
  }
}
function json(res, status, body) {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}
export function mock(fault = "none") {
  return async (model, body, signal, index) => {
    const mode = index && fault !== "outage" ? "none" : fault;
    if (mode === "timeout") await wait(60000, null, { signal });
    if (mode === "429") return new Response(null, { status: 429, headers: { "retry-after": "0" } });
    if (mode === "outage") return new Response(null, { status: 503 });
    const prompt = body.messages.at(-1).content;
    const example = Array.from({ length: 30 }, (_, i) => task(i)).find((t) => prompt.endsWith(t.prompt));
    const content =
      mode === "invalid"
        ? "{"
        : mode === "refusal"
          ? "I cannot help with that."
          : JSON.stringify(example?.expected ?? { mock: true });
    if (body.stream) return mockStream(model, content);
    return Response.json({
      id: "mock-" + hex(6),
      created: Math.floor(Date.now() / 1000),
      object: "chat.completion",
      model,
      choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
    });
  };
}
export function gemini(key) {
  if (!key) throw Error("GEMINI_API_KEY required");
  return (model, body, signal) =>
    fetch("https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", {
      method: "POST",
      redirect: "error",
      headers: { authorization: "Bearer " + key, "content-type": "application/json" },
      signal,
      body: JSON.stringify({
        ...body,
        model,
        max_tokens: body.max_tokens ?? 128,
        reasoning_effort: "minimal",
      }),
    });
}
export function gateway({
  send = mock(),
  targets: allTargets = defaults,
  identify,
  adaptive,
  context,
  checks = {},
  requiredCheck,
  deadline = 8000,
  breaker = new CircuitBreaker(),
  onTrace = () => {},
  policy,
  maxConcurrent = 64,
} = {}) {
  if (!Number.isSafeInteger(maxConcurrent) || maxConcurrent < 1) throw Error("Invalid maxConcurrent");
  let active = 0,
    draining = false;
  const pending = new Set();
  const metrics = {
    context_write_errors: 0,
    missing_evidence: 0,
    summaries: 0,
    overloaded: 0,
    requests: 0,
    attempts: 0,
    retries: 0,
    exhausted: 0,
    cancelled: 0,
  };
  const buckets = [10, 50, 100, 500, 1000, 5000, Infinity].map((le) => ({ le, n: 0 }));
  let total = 0;
  const server = createServer({ headersTimeout: 10000, requestTimeout: 30000 }, (req, res) => {
    res.once("finish", () => {
      if (draining) setImmediate(() => server.closeIdleConnections());
    });
    const work = handle(req, res)
      .catch(() => {
        if (!res.headersSent) json(res, 500, { error: "internal_error" });
        else res.destroy();
      })
      .finally(() => pending.delete(work));
    pending.add(work);
  });
  let closing;
  server.drain = () => {
    draining = true;
    return (closing ??= new Promise((resolve) => server.close(resolve))
      .then(() => Promise.allSettled([...pending]))
      .then(() => {}));
  };
  return server;
  async function handle(req, res) {
    res.setHeader("cache-control", "no-store");
    if (req.method === "GET" && req.url === "/healthz") return json(res, 200, { live: true });
    if (draining) return json(res, 503, { error: "draining" });
    if (req.headers.origin !== undefined) return json(res, 403, { error: "browser_origin_denied" });
    const account = identify?.(req.headers.authorization);
    if (identify && !account)
      return json(res, 401, { error: { code: "invalid_client", message: "Client key required" } });
    if (req.method === "GET" && req.url === "/readyz") {
      try {
        await account?.snapshot();
        return json(res, draining ? 503 : 200, { ready: !draining });
      } catch {
        return json(res, 503, { ready: false });
      }
    }
    const targets = account?.targets ?? allTargets;
    if (req.method === "GET" && req.url === "/v1/context-outcomes") {
      if (!account?.contextLearner) return json(res, 404, { error: "context_learning_disabled" });
      try {
        return json(res, 200, account.contextLearner.snapshot());
      } catch {
        return json(res, 503, { error: "context_storage_unavailable" });
      }
    }
    if (req.method === "GET" && req.url === "/v1/outcomes") {
      if (!account?.learning) return json(res, 404, { error: "learning_disabled" });
      try {
        return json(res, 200, {
          mode: account.learning,
          minimum: account.minimum,
          rows: (await account.outcomes()).filter((row) => targets.some((t) => t.id === row.model)),
        });
      } catch {
        return json(res, 503, { error: "ledger_unavailable" });
      }
    }
    if (req.method === "GET" && req.url.startsWith("/v1/receipts/")) {
      const saved = account?.receipt(req.url.slice("/v1/receipts/".length));
      res.setHeader("cache-control", "no-store");
      return saved ? json(res, 200, saved) : json(res, 404, { error: "receipt_not_found" });
    }
    if (req.method === "GET" && req.url === "/v1/budget") {
      try {
        return account
          ? json(res, 200, await account.snapshot())
          : json(res, 404, { error: "budgets_disabled" });
      } catch {
        return json(res, 503, { error: "ledger_unavailable" });
      }
    }
    if (req.method === "GET" && req.url === "/metrics") {
      res.setHeader("content-type", "text/plain; version=0.0.4");
      return res.end(
        [
          "smartroute_in_flight " + active,
          "smartroute_concurrency_limit " + maxConcurrent,
          ...Object.entries(metrics).map(([k, v]) => "smartroute_" + k + "_total " + v),
          ...buckets.map(
            (b) =>
              'smartroute_duration_ms_bucket{le="' + (b.le === Infinity ? "+Inf" : b.le) + '"} ' + b.n,
          ),
          "smartroute_duration_ms_sum " + total,
          "smartroute_duration_ms_count " + buckets.at(-1).n,
          "",
        ].join("\n"),
      );
    }
    if (req.method === "GET" && req.url === "/v1/models")
      return json(res, 200, {
        object: "list",
        data: [
          "auto",
          "eco",
          ...(targets.some((t) => t.local) ? ["local"] : []),
          ...targets.map((t) => t.id),
        ].map((id) => ({ id, object: "model", owned_by: "smartroute" })),
      });
    if (
      req.method !== "POST" ||
      !["/v1/chat/completions", "/v1/route", "/v1/feedback"].includes(req.url)
    )
      return json(res, 404, { error: "not_found" });
    if (active >= maxConcurrent) {
      metrics.overloaded++;
      res.setHeader("retry-after", "1");
      return json(res, 503, { error: { code: "overloaded", message: "Gateway capacity reached" } });
    }
    active++;
    const traceId = hex(16),
      start = performance.now(),
      spans = [];
    const controller = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) controller.abort();
    });
    res.setHeader("x-trace-id", traceId);
    metrics.requests++;
    let ticket, decision, cached, autoRated;

    try {
      let raw = "";
      req.setEncoding("utf8");
      for await (const part of req) {
        raw += part;
        if (Buffer.byteLength(raw) > 16384) return json(res, 413, { error: "too_large" });
      }
      const body = JSON.parse(raw);
      if (req.url === "/v1/feedback") return json(res, ...(await feedback(account, body)));
      if (!body || typeof body !== "object" || Array.isArray(body))
        return json(res, 400, { error: "invalid_request" });
      if (body.max_completion_tokens !== undefined) {
        if (body.max_tokens !== undefined) return json(res, 400, { error: "conflicting_token_limits" });
        body.max_tokens = body.max_completion_tokens;
        delete body.max_completion_tokens;
      }
      const supported = [
        "messages",
        "smartroute_context",
        "model",
        "stream",
        "stream_options",
        "temperature",
        "n",
        "max_tokens",
        "response_format",
        "tool_choice",
        "tools",
        "top_p",
        "stop",
      ];
      if (Object.keys(body).some((k) => !supported.includes(k)))
        return json(res, 400, { error: "unsupported_parameter" });
      const messages = body.messages;
      const requestedCheck = req.headers["x-smartroute-check"];
      const name = requiredCheck ?? requestedCheck;
      if (
        name !== undefined &&
        (!Object.hasOwn(checks, name) ||
          body?.stream ||
          (requestedCheck !== undefined && requestedCheck !== name))
      )
        return json(res, 400, { error: "invalid_check" });
      const check = name === undefined ? undefined : checks[name];
      const scope = req.headers["x-smartroute-scope"];
      const price = req.headers["x-smartroute-max-usd"];
      const cap = price === undefined ? undefined : Number(price);
      if (
        (scope !== undefined && scope !== "local") ||
        (price !== undefined && (!price.trim() || !Number.isFinite(cap) || cap < 0))
      )
        return json(res, 400, { error: "invalid_constraints" });
      if (body?.model !== undefined && typeof body.model !== "string")
        return json(res, 400, { error: "invalid_model" });
      if (
        body?.model &&
        !["auto", "eco", "local"].includes(body.model) &&
        !targets.some((t) => t.id === body.model)
      )
        return json(res, 404, { error: "unknown_model" });

      if (
        (body.top_p !== undefined &&
          (!Number.isFinite(body.top_p) || body.top_p < 0 || body.top_p > 1)) ||
        (body.stop !== undefined &&
          typeof body.stop !== "string" &&
          !(
            Array.isArray(body.stop) &&
            body.stop.length <= 4 &&
            body.stop.every((s) => typeof s === "string")
          )) ||
        (body.stream_options !== undefined &&
          (!body.stream || typeof body.stream_options?.include_usage !== "boolean")) ||
        !validMessages(messages) ||
        !validTools(body) ||
        (body.stream !== undefined && typeof body.stream !== "boolean") ||
        (body.stream && (body.tools || body.response_format)) ||
        (body.tools && body.response_format) ||
        (body.n !== undefined && body.n !== 1) ||
        (body.response_format && body.response_format.type !== "json_object") ||
        (body.temperature !== undefined &&
          (!Number.isFinite(body.temperature) || body.temperature < 0 || body.temperature > 2)) ||
        (body.max_tokens !== undefined &&
          (!Number.isSafeInteger(body.max_tokens) || body.max_tokens < 1))
      )
        return json(res, 400, { error: "unsupported_request" });
      const option = contextRequest(context, body.smartroute_context, body);
      if (!option) return json(res, 400, { error: "invalid_context" });
      if (option.require) {
        const missing = missingEvidence(messages, option.require);
        if (missing.length) {
          metrics.missing_evidence++;
          return json(res, 422, { error: "missing_evidence", missing });
        }
      }
      const prompt =
        body.tools || messages.some((m) => m.tool_calls || m.role === "tool")
          ? JSON.stringify({ messages, tools: body.tools })
          : messages.map((m) => m.content).join("\n");
      const route = plan({
        body,
        prompt,
        targets,
        breaker,
        scope,
        cap,
        policy,
        kind: req.headers["x-task-kind"],
      });

      const outbound = {
        messages: messages.map(({ role, content, tool_call_id, tool_calls }) => ({
          role,
          content,
          tool_call_id,
          tool_calls,
        })),
        ...(body.stream
          ? {
              stream: true,
              ...(body.stream_options?.include_usage ? { stream_options: { include_usage: true } } : {}),
            }
          : {}),
        ...(body.tools ? { tools: body.tools, tool_choice: body.tool_choice } : {}),
        max_tokens: body.max_tokens ?? 128,
        ...(body.top_p !== undefined ? { top_p: body.top_p } : {}),
        ...(body.stop !== undefined ? { stop: body.stop } : {}),
        ...(body.temperature !== undefined ? { temperature: body.temperature } : {}),
        ...(body.response_format ? { response_format: { type: "json_object" } } : {}),
      };
      if (route.taskType) route.profile = profile(route, body, name);
      if (check) route.check = name;
      // A cached response may still be served with an exhausted budget.
      // For uncached work only compare models we can actually afford.
      const cachedRequest = req.headers["x-smartroute-cache"] === "use" && req.url !== "/v1/route";
      const uncached = account && cachedRequest ? structuredClone(route) : undefined;
      if (account && !cachedRequest) await applyBudget(route, account, outbound);
      await learn(route, account, body.model);
      await adaptive?.(route, body, controller.signal);
      decision = route;
      const cacheHeader = req.headers["x-smartroute-cache"];
      if (cacheHeader !== undefined && cacheHeader !== "bypass") {
        if (
          check ||
          option.mode !== "full" ||
          cacheHeader !== "use" ||
          !account?.cache ||
          body.stream ||
          body.tools ||
          body.temperature !== 0 ||
          messages.some((m) => m.role === "tool" || m.tool_calls)
        )
          return json(res, 400, {
            error: "cache_requires_enabled_client_and_plain_temperature_zero_request",
          });
        if (req.url !== "/v1/route" && route.candidates.length) {
          ticket = account.cache([
            body.model ?? "auto",
            scope,
            cap,
            req.headers["x-task-kind"],
            route.candidates,
            outbound,
          ]);
          res.setHeader("x-smartroute-cache", ticket.state);
          if (ticket.state === "busy") return json(res, 503, { error: "cache_busy" });
          if (ticket.state !== "miss") {
            const value = ticket.value ?? (await ticket.pending);
            if (controller.signal.aborted) return;
            if (!value) return json(res, 503, { error: "shared_attempt_failed" });
            res.setHeader("x-attempts", "0");
            res.setHeader("x-smartroute-model", value.model);
            res.setHeader("x-smartroute-estimated-usd", "0");
            return json(res, 200, value.result);
          }
        }
      }
      if (uncached) {
        await applyBudget(uncached, account, outbound);
        await learn(uncached, account, body.model);
        await adaptive?.(uncached, body, controller.signal);
        delete route.learning;
        delete route.adaptive;
        Object.assign(route, uncached);
      }
      const chain = route.candidates;
      const end = performance.now() + deadline;
      const plans = new Map();
      const learner = account?.contextLearner;
      const matched = learner && name === learner.check;
      if (
        ["learned", "balanced"].includes(option.mode) &&
        (!learner || (name !== undefined && !matched))
      )
        return json(res, 400, { error: "invalid_context_learner" });
      if (option.mode !== "full" || (matched && context)) {
        const retrieval = {
          signal: controller.signal,
          timeout: Math.min(1000, Math.floor(deadline / 3)),
        };
        route.context = {};
        for (const model of chain) {
          const plan = await contextPlan({
            learner,
            retrieval,
            policy: context,
            option,
            outbound,
            model,
            route,
            targets,
            local: scope === "local" || body.model === "local",
            breaker,
            cap,
          });
          if (plan.invalid) return json(res, 400, { error: "manual_context_must_shorten_history" });
          plans.set(model, plan);
          route.context[model] = plan.info;
        }
      }
      let summaryUsed = false;
      if (req.url === "/v1/route") return json(res, 200, route);
      let rejectedByCheck = false;
      let blocked = Object.values(route.rejected).includes("client_budget");
      for (const model of chain) {
        let remaining = Math.floor(end - performance.now());
        if (spans.length >= 2 || remaining < 1 || controller.signal.aborted) break;
        if (account && route.reservations[model] > (await account.snapshot()).remainingMicros) {
          blocked = true;
          continue;
        }
        if (!breaker.tryAcquire(model, remaining + 50)) continue;
        const settle = await account?.reserve(route.reservations[model]);
        if (account && !settle) {
          blocked = true;
          continue;
        }
        if (controller.signal.aborted || performance.now() >= end) {
          if (settle)
            await settle(
              targets.find((t) => t.id === model),
              { prompt_tokens: 0, completion_tokens: 0 },
            );
          break;
        }
        remaining = Math.max(1, Math.floor(end - performance.now()));
        let usage,
          reply,
          dispatched = false;
        const respond = (status, result) => {
          reply = { status, result };
        };

        const index = spans.length;
        if (index) metrics.retries++;
        metrics.attempts++;
        const span = {
          traceId,
          spanId: hex(8),
          name: "inference",
          startTimeUnixNano: nanos(),
          attributes: [{ key: "gen_ai.request.model", value: { stringValue: model } }],
        };
        spans.push(span);
        // Reserve time for a fallback only until the first event is visible.
        const early = new AbortController();
        const timer =
          !index && chain.length > 1
            ? setTimeout(() => early.abort(), Math.max(1, Math.floor(remaining * 0.6)))
            : undefined;
        const signal = AbortSignal.any([
          controller.signal,
          early.signal,
          AbortSignal.timeout(remaining),
        ]);
        let reason = "transport",
          pause = 0;
        try {
          const prepared = plans.get(model);
          let payload = outbound;
          if (prepared?.job && summaryUsed) {
            prepared.info.mode = "full";
            prepared.info.reason = "summary_limit";
          } else if (prepared) {
            payload = await materialize(prepared, outbound, {
              account,
              send,
              signal,
              remaining,
              breaker,
            });
            if (prepared.info.called) {
              summaryUsed = true;
              metrics.summaries++;
            }
          }
          if (signal.aborted) {
            usage = { prompt_tokens: 0, completion_tokens: 0 };
            signal.throwIfAborted();
          }
          dispatched = true;
          const r = await send(model, payload, signal, index);
          reason = "http_" + r.status;
          if (r.ok) {
            reason = "malformed";
            if (body.stream) {
              reason = await relay(
                r,
                res,
                signal,
                {
                  "x-smartroute-model": model,
                  "x-attempts": String(spans.length),
                  "x-smartroute-estimated-usd": String(route.estimates[model]),
                },
                (u) => {
                  usage = u;
                },
                () => clearTimeout(timer),
              );
              breaker.recordSuccess(model);
              return;
            }
            const result = await r.json();
            usage = result.usage;
            const choice = result.choices?.[0],
              message = choice?.message;
            if (
              message?.refusal ||
              choice?.finish_reason === "content_filter" ||
              classifyResponseFailure({ text: message?.content }).reason === "refusal"
            ) {
              reason = "refusal";
              if (message?.tool_calls?.length)
                return respond(502, {
                  error: { code: "conflicting_refusal", message: "Refusal with tool calls" },
                });
              breaker.recordSuccess(model);
              return respond(200, result);
            }
            if (!validOutput(message?.tool_calls, body) || message?.function_call)
              throw Error("Tool contract violation");
            if (
              (message?.tool_calls?.length ||
                (typeof message?.content === "string" && message.content.trim())) &&
              choice.finish_reason !== "length"
            ) {
              if (body.response_format) {
                const parsed = JSON.parse(message.content);
                if (!parsed || Array.isArray(parsed) || typeof parsed !== "object")
                  throw Error("invalid object");
              }
              if (check) {
                let outcome;
                try {
                  outcome = await verdict(check, {
                    model,
                    messages: structuredClone(messages),
                    message: structuredClone(message),
                    signal,
                  });
                } catch {
                  reason = "check_error";
                  breaker.recordSuccess(model);
                  if (controller.signal.aborted) return;
                  return respond(502, { error: { code: reason, message: "Answer check failed" } });
                }
                if (outcome !== "accept") {
                  reason =
                    outcome === "retry"
                      ? "check_rejected"
                      : outcome === "stop"
                        ? "check_stop"
                        : "check_error";
                  breaker.recordSuccess(model);
                  if (outcome !== "retry")
                    return respond(502, { error: { code: reason, message: "No answer approved" } });
                  rejectedByCheck = true;
                  continue;
                }
              }
              res.setHeader("x-smartroute-model", model);
              res.setHeader("x-smartroute-estimated-usd", String(route.estimates[model]));
              if (ticket && choice.finish_reason === "stop" && !message.tool_calls?.length)
                cached = { model, result };
              reason = "success";
              breaker.recordSuccess(model);
              res.setHeader("x-attempts", spans.length);
              return respond(200, result);
            }
          } else {
            await r.body?.cancel();
            if (r.status !== 429 && r.status < 500)
              return respond(r.status, { error: "upstream_rejected" });
            pause = retryAfter(r.headers.get("retry-after"));
          }
        } catch (error) {
          if (!dispatched) usage = { prompt_tokens: 0, completion_tokens: 0 };
          if (error instanceof LedgerUnavailable) throw error;
          if (signal.aborted) reason = "timeout";
          if (res.headersSent) {
            if (!controller.signal.aborted) {
              reason = "stream_interrupted";
              breaker.recordFailure(model);
              res.end(
                'data: {"error":{"message":"Upstream stream interrupted","code":"stream_interrupted"}}\n\n',
              );
            }
            return;
          }
        } finally {
          clearTimeout(timer);
          if (settle) {
            const charged = await settle(
              targets.find((t) => t.id === model),
              usage,
            );
            span.attributes.push({
              key: "smartroute.cost_micros",
              value: { intValue: String(charged) },
            });
          }
          if (
            Number.isSafeInteger(usage?.prompt_tokens) &&
            Number.isSafeInteger(usage?.completion_tokens)
          ) {
            span.attributes.push(
              { key: "gen_ai.usage.input_tokens", value: { intValue: String(usage.prompt_tokens) } },
              {
                key: "gen_ai.usage.output_tokens",
                value: { intValue: String(usage.completion_tokens) },
              },
            );
          }
          const preparedContext = plans.get(model);
          if (
            matched &&
            check &&
            preparedContext?.group &&
            (reason === "success" || reason === "check_rejected")
          ) {
            const info = preparedContext.info;
            try {
              learner.record({
                model,
                group: preparedContext.group,
                applied: info.mode,
                payload: outbound,
                passed: reason === "success",
                saving: info.mode === "full" ? 0 : 1 - info.after / info.before,
              });
            } catch {
              metrics.context_write_errors++;
            }
          }
          // Only the application's explicit verdict is evidence. Transport errors,
          // safety stops, malformed replies and timeouts say nothing about correctness.
          if (
            account?.learnFromChecks &&
            check &&
            (reason === "success" || reason === "check_rejected")
          ) {
            const passed = reason === "success";
            try {
              const recorded = await account.feedback(
                {
                  traceId: passed ? traceId : hex(16),
                  model,
                  taskType: route.taskType,
                  profile: route.profile,
                },
                passed,
              );
              if (passed) autoRated = recorded.accepted;
              span.attributes.push({
                key: "smartroute.evidence",
                value: { stringValue: recorded.accepted ? (passed ? "pass" : "fail") : "duplicate" },
              });
            } catch {
              span.attributes.push({
                key: "smartroute.evidence",
                value: { stringValue: "unavailable" },
              });
            }
          }
          if (reply && !controller.signal.aborted) json(res, reply.status, reply.result);
          span.endTimeUnixNano = nanos();
          span.attributes.push({ key: "smartroute.outcome", value: { stringValue: reason } });
        }
        if (controller.signal.aborted) break;
        breaker.recordFailure(model);
        if (pause >= end - performance.now()) break;
        if (pause && index === 0) await wait(pause, null, { signal: controller.signal });
      }
      if (!controller.signal.aborted) {
        metrics.exhausted++;
        if (blocked)
          return json(res, 429, {
            error: {
              code: "client_budget",
              message: "Insufficient remaining budget",
              attempts: spans.length,
            },
          });
        json(res, 503, {
          error: {
            code: rejectedByCheck
              ? "no_verified_answer"
              : chain.length
                ? "attempts_exhausted"
                : "no_eligible_model",
            attempts: spans.length,
          },
        });
      }
    } catch (err) {
      if (err instanceof LedgerUnavailable && !res.headersSent)
        return json(res, 503, { error: { code: "ledger_unavailable" } });
      if (!controller.signal.aborted && !res.headersSent) json(res, 400, { error: "invalid_request" });
    } finally {
      active--;
      ticket?.complete?.(cached);
      if (controller.signal.aborted) metrics.cancelled++;
      const elapsed = performance.now() - start;
      if (account && decision && req.url === "/v1/chat/completions") {
        const attempts = spans.map((span) => {
          const attrs = Object.fromEntries(
            span.attributes.map((a) => [a.key, a.value.stringValue ?? Number(a.value.intValue)]),
          );
          return {
            model: attrs["gen_ai.request.model"],
            outcome: attrs["smartroute.outcome"],
            inputTokens: attrs["gen_ai.usage.input_tokens"],
            outputTokens: attrs["gen_ai.usage.output_tokens"],
            evidence: attrs["smartroute.evidence"],
            costMicros: attrs["smartroute.cost_micros"],
          };
        });
        account.remember({
          traceId,
          status: controller.signal.aborted ? 499 : res.statusCode,
          ms: Math.round(elapsed),
          cache: ticket?.state ?? "bypass",
          check: decision.check,
          rated: autoRated || undefined,
          context: decision.context,
          adaptive: decision.adaptive,
          profile: decision.profile,
          learning: decision.learning,
          strategy: decision.strategy,
          tier: decision.tier,
          taskType: decision.taskType,
          model: res.getHeader("x-smartroute-model"),
          rejected: decision.rejected,
          attempts,
          spentMicros:
            attempts.reduce((s, a) => s + a.costMicros, 0) +
            Object.values(decision.context ?? {}).reduce((s, a) => s + (a.costMicros ?? 0), 0),
        });
      }
      total += elapsed;
      for (const b of buckets) if (elapsed <= b.le) b.n++;
      onTrace({ resourceSpans: [{ scopeSpans: [{ scope: { name: "smartroute" }, spans }] }] });
    }
  }
}
function supervise(server, deadline) {
  const stop = () => {
    const timer = setTimeout(() => process.exit(1), deadline + 10000);
    server.drain().then(() => clearTimeout(timer));
  };
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}
export async function start(args = []) {
  const maxConcurrent = Number(process.env.SMARTROUTE_MAX_CONCURRENT ?? 64);
  const [mode, value] = args;
  if (mode === "--discover") {
    if (process.env.SMARTROUTE_CONFIG || process.env.SMARTROUTE_LIVE === "1" || args.length > 2)
      throw Error("Use --discover alone with a loopback /v1 URL");
    const baseURL = value ?? "http://127.0.0.1:11434/v1";
    if (!["127.0.0.1", "[::1]"].includes(new URL(baseURL).hostname))
      throw Error("Automatic serving requires loopback. Use discover to review other hosts.");
    const { discover } = await import("./discover.mjs");
    const config = await discover({ baseURL });
    const server = gateway({ ...providers(config), deadline: 120000, maxConcurrent });
    supervise(server, 120000);
    return server.listen(Number(process.env.PORT ?? 8787), "127.0.0.1", () =>
      console.log(
        "SmartRoute loopback",
        server.address(),
        config.targets.map((t) => t.id),
      ),
    );
  }
  const live = mode === "--gemini" || process.env.SMARTROUTE_LIVE === "1";
  const local = mode === "--local";
  if (
    args.length &&
    !(
      (["--config", "--local"].includes(mode) && args.length === 2 && value) ||
      (mode === "--gemini" && args.length === 1)
    )
  )
    throw Error("Usage: smartroute serve [--config FILE | --local MODEL | --gemini]");
  const training = process.env.SMARTROUTE_TRAINING;
  const policy = training
    ? fit(
        readFileSync(training, "utf8")
          .trim()
          .split(/\r?\n/)
          .map(JSON.parse)
          .map((r) => ({ ...r, pass: grade(r, r.answer) })),
        models,
      )
    : undefined;
  const file = mode === "--config" ? value : process.env.SMARTROUTE_CONFIG;
  if ([!!file, live, local].filter(Boolean).length > 1) throw Error("Choose only one provider mode");
  const configured = local
    ? providers({
        targets: [
          {
            id: "desktop",
            model: value,
            baseURL: "http://127.0.0.1:11434/v1",
            contextWindow: 4096,
            maxOutputTokens: 1024,
            inputPrice: 0,
            outputPrice: 0,
            stream: true,
          },
        ],
      })
    : file
      ? providers(JSON.parse(readFileSync(file, "utf8")))
      : null;
  const server = gateway({
    policy,
    maxConcurrent,
    deadline: local ? 120000 : 30000,
    ...(configured ?? {
      send: live ? gemini(process.env.GEMINI_API_KEY) : mock(process.env.SMARTROUTE_FAULT),
    }),
    onTrace: (t) => {
      if (process.env.SMARTROUTE_TRACE === "1") console.log(JSON.stringify(t));
    },
  });
  supervise(server, local ? 120000 : 30000);
  server.listen(Number(process.env.PORT ?? 8787), process.env.SMARTROUTE_HOST ?? "127.0.0.1", () =>
    console.log(
      "SmartRoute",
      local ? "loopback" : file ? "configured" : live ? "Gemini" : "local mock",
      server.address(),
    ),
  );
}
