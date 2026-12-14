import { createInterface } from "node:readline";
import { readFileSync } from "node:fs";
const version = JSON.parse(readFileSync(new URL("../package.json", import.meta.url))).version;
const supported = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const trace = { type: "string", pattern: "^[a-f0-9]{32}$" };
const prompt = { type: "string", minLength: 1, maxLength: 3000 };
const chat = {
  prompt,
  model: { type: "string", minLength: 1, maxLength: 128 },
  maxTokens: { type: "integer", minimum: 1, maximum: 2048 },
  localOnly: { type: "boolean" },
};
function tool(name, description, properties = {}, required = [], readOnly = true) {
  return {
    name,
    description,
    inputSchema: { type: "object", additionalProperties: false, properties, required },
    annotations: { readOnlyHint: readOnly, destructiveHint: false, openWorldHint: true },
  };
}
function valid(schema, args) {
  if (
    !args ||
    typeof args !== "object" ||
    Array.isArray(args) ||
    schema.required.some((k) => !Object.hasOwn(args, k))
  )
    return false;
  return Object.entries(args).every(([k, v]) => {
    if (!Object.hasOwn(schema.properties, k)) return false;
    const p = schema.properties[k];
    if (p.type === "integer") return Number.isInteger(v) && v >= p.minimum && v <= p.maximum;
    if (typeof v !== p.type) return false;
    if (p.pattern) return new RegExp(p.pattern).test(v);
    return p.type !== "string" || (v.length >= p.minLength && v.length <= p.maxLength);
  });
}

export function start(flags) {
  if (flags.some((f) => !["--allow-inference", "--allow-feedback"].includes(f)))
    throw Error("Unknown MCP option");
  const base = new URL(process.env.SMARTROUTE_URL ?? "http://127.0.0.1:8787/v1");
  if (
    base.username ||
    base.password ||
    base.search ||
    base.hash ||
    !(
      base.protocol === "https:" ||
      (base.protocol === "http:" && ["127.0.0.1", "[::1]"].includes(base.hostname))
    )
  )
    throw Error("Use literal loopback or HTTPS");
  const key = process.env.SMARTROUTE_CLIENT_KEY;
  const tools = [
    tool("list_models", "List available SmartRoute model aliases."),
    tool(
      "preview_route",
      "Classify a prompt and show candidates, exclusions and estimated spend without inference.",
      chat,
      ["prompt"],
    ),
    tool("get_outcomes", "Read aggregate task outcomes for the configured client."),
    tool("get_budget", "Read the authenticated client budget in microdollars."),
    tool("get_receipt", "Read metadata for a completed gateway request.", { traceId: trace }, [
      "traceId",
    ]),
  ];
  if (flags.includes("--allow-inference"))
    tools.push(
      tool(
        "ask_model",
        "Send a text prompt for inference. This may incur charges. Returns the answer and receipt ID.",
        chat,
        ["prompt"],
        false,
      ),
    );
  if (flags.includes("--allow-feedback"))
    tools.push(
      tool(
        "rate_answer",
        "Record an explicit application outcome once for this receipt. Only rate when the user or application provides the outcome.",
        { traceId: trace, passed: { type: "boolean" } },
        ["traceId", "passed"],
        false,
      ),
    );
  const active = new Map();
  const send = (value) => process.stdout.write(JSON.stringify(value) + "\n");
  let initialized = false;
  async function call(name, args, signal) {
    let path, body;
    switch (name) {
      case "list_models":
        path = "/models";
        break;
      case "get_outcomes":
        path = "/outcomes";
        break;
      case "rate_answer":
        path = "/feedback";
        body = args;
        break;
      case "get_budget":
        path = "/budget";
        break;
      case "get_receipt":
        path = "/receipts/" + args.traceId;
        break;
      default:
        path = name === "ask_model" ? "/chat/completions" : "/route";
        body = {
          model: args.model ?? "auto",
          max_tokens: args.maxTokens ?? 128,
          messages: [{ role: "user", content: args.prompt }],
        };
    }
    const r = await fetch(base.href.replace(/\/$/, "") + path, {
      method: body ? "POST" : "GET",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(125000)]),
      headers: {
        "content-type": "application/json",
        ...(key ? { authorization: "Bearer " + key } : {}),
        ...(args.localOnly ? { "x-smartroute-scope": "local" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!r.ok) {
      await r.body?.cancel();
      throw Error("Gateway returned HTTP " + r.status);
    }
    const value = await r.json();
    return name === "ask_model"
      ? {
          traceId: r.headers.get("x-trace-id"),
          model: r.headers.get("x-smartroute-model"),
          answer: value.choices?.[0]?.message?.content ?? null,
        }
      : value;
  }
  async function handle(line) {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Invalid JSON" } });
    }
    const { id, method, params = {} } = msg ?? {};
    const error = (code, message) => send({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
    const ok = (result) => send({ jsonrpc: "2.0", id, result });
    if (msg?.jsonrpc !== "2.0" || typeof method !== "string") return error(-32600, "Invalid request");
    if (id === undefined) {
      if (method === "notifications/cancelled") active.get(params?.requestId)?.abort();
      return;
    }
    if (typeof id !== "number" && typeof id !== "string") return error(-32600, "Invalid request ID");
    if (method === "ping") return ok({});
    if (method === "initialize") {
      initialized = true;
      return ok({
        protocolVersion: supported.includes(params?.protocolVersion)
          ? params.protocolVersion
          : supported[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "smartroute", version },
      });
    }
    if (!initialized) return error(-32002, "Initialize first");
    if (method === "tools/list") return ok({ tools });
    if (method !== "tools/call") return error(-32601, "Unknown method");
    const spec = tools.find((t) => t.name === params?.name),
      args = params?.arguments ?? {};
    if (!spec || !valid(spec.inputSchema, args)) return error(-32602, "Invalid or disabled tool");
    if (active.has(id) || active.size >= 32) return error(-32000, "Too many requests or duplicate ID");
    const controller = new AbortController();
    active.set(id, controller);
    try {
      const result = await call(spec.name, args, controller.signal);
      if (!controller.signal.aborted) ok({ content: [{ type: "text", text: JSON.stringify(result) }] });
    } catch (e) {
      if (!controller.signal.aborted)
        ok({
          isError: true,
          content: [
            {
              type: "text",
              text: /^Gateway returned HTTP \d+$/.test(e.message) ? e.message : "Gateway unavailable",
            },
          ],
        });
    } finally {
      active.delete(id);
    }
  }
  const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
  input.on("line", (line) => void handle(line));
  input.on("close", () => {
    for (const c of active.values()) c.abort();
  });
}
