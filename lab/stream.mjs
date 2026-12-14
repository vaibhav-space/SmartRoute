import { once } from "node:events";

// An upstream may emit a role-only frame before a 200 response fails. Keep that
// frame private until the first content or refusal. Never combine two answers.
export async function relay(response, res, signal, headers, onUsage = () => {}, onCommit = () => {}) {
  if (
    !response.body ||
    !response.headers.get("content-type")?.toLowerCase().startsWith("text/event-stream")
  ) {
    await response.body?.cancel();
    throw Error("Expected SSE");
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder("utf8", { fatal: true });
  const abort = () => reader.cancel().catch(() => {});
  signal.addEventListener("abort", abort, { once: true });
  let buffer = "",
    prefix = "",
    finished = false,
    terminal = false;
  async function emit(text) {
    signal.throwIfAborted();
    if (!res.write(text)) await once(res, "drain", { signal });
  }
  try {
    while (true) {
      signal.throwIfAborted();
      const { value, done } = await reader.read();
      if (done) throw Error("Incomplete SSE");
      buffer += decoder.decode(value, { stream: true });
      let sep;
      while ((sep = /\r?\n\r?\n/.exec(buffer))) {
        const event = buffer.slice(0, sep.index);
        buffer = buffer.slice(sep.index + sep[0].length);
        const data = event
          .split(/\r?\n/)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n");
        if (!data) continue;
        if (data.trim() === "[DONE]") {
          if (!res.headersSent || !finished) throw Error("No complete answer");
          await emit("data: [DONE]\n\n");
          res.end();
          return terminal ? "refusal" : "success";
        }
        const frame = JSON.parse(data);
        if (!Array.isArray(frame.choices) || frame.error) throw Error("Invalid SSE");
        if (frame.usage) onUsage(frame.usage);
        const choice = frame.choices[0];
        if (choice?.delta?.tool_calls || choice?.delta?.function_call) throw Error("Unexpected tool");
        if (choice?.finish_reason) finished = true;
        if (choice?.delta?.refusal || choice?.finish_reason === "content_filter") terminal = true;
        const wire = "data: " + JSON.stringify(frame) + "\n\n";
        if (!res.headersSent) {
          prefix += wire;
          if (prefix.length > 65536) throw Error("Oversized SSE prelude");
          if (!terminal && !choice?.delta?.content) continue;
          signal.throwIfAborted();
          onCommit();
          res.writeHead(200, {
            "content-type": "text/event-stream; charset=utf-8",
            "cache-control": "no-store",
            "x-accel-buffering": "no",
            ...headers,
          });
          await emit(prefix);
          prefix = "";
        } else await emit(wire);
      }
      if (buffer.length > 262144) throw Error("Oversized event");
    }
  } finally {
    signal.removeEventListener("abort", abort);
    await reader.cancel().catch(() => {});
  }
}
export function mockStream(model, content) {
  const data = [{ role: "assistant" }, { content }, {}]
    .map(
      (delta, i) =>
        "data: " +
        JSON.stringify({
          id: "mock",
          object: "chat.completion.chunk",
          model,
          created: 1,
          choices: [{ index: 0, delta, finish_reason: i === 2 ? "stop" : null }],
        }) +
        "\n\n",
    )
    .join("");
  return new Response(data + "data: [DONE]\n\n", { headers: { "content-type": "text/event-stream" } });
}
