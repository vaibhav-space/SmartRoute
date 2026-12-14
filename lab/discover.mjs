import { createHash } from "node:crypto";
import { providers } from "./targets.mjs";

// Read one explicit endpoint. Never walk a subnet, download weights or silently
// substitute a cloud target when a local server is unavailable.
export async function discover({
  baseURL = "http://127.0.0.1:11434/v1",
  apiKeyEnv,
  format = "openai",
} = {}) {
  if (!["ollama", "openai"].includes(format)) throw Error("Choose ollama or openai");
  const url = new URL(baseURL);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" && ["127.0.0.1", "[::1]"].includes(url.hostname))
    )
  )
    throw Error("Use literal loopback or HTTPS");
  const key = apiKeyEnv ? process.env[apiKeyEnv] : undefined;
  if (apiKeyEnv && !key) throw Error("Missing discovery credential");
  const root = url.href.replace(/\/$/, "");
  const ollama = format === "ollama";
  const endpoint = ollama ? url.origin + "/api/tags" : root + "/models";
  const response = await fetch(endpoint, {
    redirect: "error",
    signal: AbortSignal.timeout(5000),
    headers: key ? { authorization: "Bearer " + key } : {},
  });
  if (!response.ok) throw Error("Model listing returned HTTP " + response.status);
  const data = await response.json();
  const rows = ollama ? data.models : data.data;
  if (!Array.isArray(rows) || rows.length > 1024) throw Error("Expected up to 1024 models");
  const names = new Set(),
    targets = [];
  for (const r of rows) {
    const model = ollama ? r?.name : r?.id;
    if (
      typeof model !== "string" ||
      !model.trim() ||
      model.length > 512 ||
      names.has(model) ||
      r.remote_host ||
      r.remote_model ||
      /:.*cloud$/i.test(model)
    )
      continue;
    names.add(model);
    const prefix = model.replace(/[^a-zA-Z0-9_.-]/g, "-").slice(0, 48);
    const id = "host/" + prefix + "-" + createHash("sha256").update(model).digest("hex").slice(0, 10);
    const size = r.max_model_len ?? r.context_length;
    const contextWindow = Number.isSafeInteger(size) && size >= 512 ? size : 4096;
    targets.push({
      id,
      model,
      baseURL: ollama ? url.origin + "/v1" : root,
      ...(apiKeyEnv ? { apiKeyEnv } : {}),
      contextWindow,
      maxOutputTokens: Math.min(1024, Math.floor(contextWindow / 2)),
      inputPrice: 0,
      outputPrice: 0,
      stream: true,
      tools: false,
      json: false,
    });
  }
  if (!targets.length) throw Error("No usable models returned by configured host");
  targets.sort((a, b) => a.id.localeCompare(b.id, "en"));
  const config = { targets };
  providers(config);
  return config;
}
export async function command(args) {
  const [baseURL, format, apiKeyEnv] = args;
  if (args.length > 3) throw Error("Usage: smartroute discover [BASE_URL] [openai|ollama] [KEY_ENV]");
  const config = await discover({ baseURL, format, apiKeyEnv });
  console.error(
    "Review before serving. Prices default to zero. Check model type, token limits, endpoint locality and streaming support.",
  );
  console.log(JSON.stringify(config, null, 2));
}
