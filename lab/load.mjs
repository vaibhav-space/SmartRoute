import { once } from "node:events";
import { cpus } from "node:os";
import { gateway, mock } from "./gateway.mjs";
import { select } from "./policy.mjs";
const failed = select("hello").decision.model;
let rejected = 0,
  recovered = 0;
const server = gateway({
  send: (model, ...args) => {
    if (model === failed) {
      rejected++;
      return new Response(null, { status: 429 });
    }
    return mock()(model, ...args);
  },
});
server.listen(0, "127.0.0.1");
await once(server, "listening");
const endpoint = "http://127.0.0.1:" + server.address().port + "/v1/chat/completions";
const ms = [];
let errors = 0;
async function request() {
  const start = performance.now();
  const r = await fetch(endpoint, {
    method: "POST",
    body: JSON.stringify({ messages: [{ role: "user", content: "hello" }] }),
  });
  await r.text();
  if (!r.ok) errors++;
  if (r.headers.get("x-attempts") === "2") recovered++;
  ms.push(performance.now() - start);
}
try {
  const concurrency = 10;
  const start = performance.now();
  await Promise.all(
    Array.from({ length: concurrency }, async () => {
      for (let i = 0; i < 100; i++) await request();
    }),
  );
  const seconds = (performance.now() - start) / 1000;
  ms.sort((a, b) => a - b);
  console.log(
    JSON.stringify(
      {
        test: "Loopback HTTP, fixed primary 429, in-process mock fallback",
        node: process.version,
        cpu: cpus()[0].model,
        concurrency,
        requests: ms.length,
        errors,
        rejected,
        recovered,
        rps: Math.round(ms.length / seconds),
        p50ms: ms[499],
        p95ms: ms[949],
        p99ms: ms[989],
      },
      null,
      2,
    ),
  );
  if (errors || recovered !== rejected || !rejected || rejected >= ms.length) process.exitCode = 1;
} finally {
  server.close();
}
