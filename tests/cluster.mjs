import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
const supported = Number(process.versions.node.split(".")[0]) >= 22;
test(
  "two gateway processes share a durable balance, refuse outages and reconcile actual usage",
  { skip: !supported, timeout: 20000 },
  async (t) => {
    const { ledger } = await import("../lab/ledger.mjs");
    const dir = mkdtempSync(join(tmpdir(), "sr-test-"));
    const token = randomUUID(),
      key = randomUUID();
    const options = { token, path: join(dir, "budget.db"), limits: { demo: 420 } };
    t.after(() => rmSync(dir, { force: true, recursive: true }));
    async function listen(server, port = 0) {
      server.listen(port, "127.0.0.1");
      await once(server, "listening");
      t.after(() => {
        server.closeAllConnections();
        server.close();
      });
      return "http://127.0.0.1:" + server.address().port;
    }
    const coordinator = ledger(options);
    const url = (await listen(coordinator)) + "/ledger";
    let calls = 0,
      unlock,
      started;
    const open = new Promise((r) => (unlock = r)),
      first = new Promise((r) => (started = r));
    const baseURL = await listen(
      createServer(async (req, res) => {
        calls++;
        started();
        await open;
        res.end(
          JSON.stringify({
            choices: [{ message: { content: "ok" }, finish_reason: "stop" }],
            usage: { prompt_tokens: 10, completion_tokens: 2 },
          }),
        );
      }),
    );
    const config = {
      targets: [
        {
          id: "a",
          model: "a",
          baseURL,
          contextWindow: 4096,
          maxOutputTokens: 256,
          inputPrice: 1,
          outputPrice: 2,
        },
      ],
      clients: [
        { keyEnv: "CLIENT", learning: "shadow", allow: ["a"], ledger: { url, account: "demo" } },
      ],
    };
    const file = join(dir, "config.json");
    writeFileSync(file, JSON.stringify(config));
    async function replica() {
      const child = spawn(process.execPath, ["bin/smartroute.mjs", "serve", "--config", file], {
        env: { PATH: process.env.PATH, CLIENT: key, PORT: "0", SMARTROUTE_LEDGER_TOKEN: token },
      });
      t.after(() => child.kill());
      const [line] = await once(child.stdout, "data");
      return "http://127.0.0.1:" + line.toString().match(/port: (\d+)/)[1] + "/v1";
    }
    const [a, b] = await Promise.all([replica(), replica()]);
    const headers = { authorization: "Bearer " + key };
    const ask = (host) =>
      fetch(host + "/chat/completions", {
        headers,
        method: "POST",
        body: JSON.stringify({ messages: [{ role: "user", content: "hi" }] }),
      });
    const budget = async (host) => (await fetch(host + "/budget", { headers })).json();
    const pending = ask(a);
    await first;
    assert.ok((await budget(b)).reservedMicros > 210);
    const others = await Promise.all(Array.from({ length: 32 }, (_, i) => ask(i % 2 ? a : b)));
    unlock();
    assert.ok(others.every((r) => r.status === 429));
    const done = await pending;
    assert.equal(done.status, 200);
    const rate = () =>
      fetch(a + "/feedback", {
        headers,
        method: "POST",
        body: JSON.stringify({ traceId: done.headers.get("x-trace-id"), passed: true }),
      });
    assert.equal((await rate()).status, 200);
    assert.equal((await rate()).status, 409);

    assert.equal((await budget(b)).spentMicros, 14);
    assert.equal(calls, 1);
    const port = coordinator.address().port;
    await new Promise((r) => coordinator.close(r));
    assert.equal((await ask(b)).status, 503);
    assert.equal(calls, 1);
    await listen(ledger(options), port);
    assert.equal((await budget(a)).remainingMicros, 406);
    assert.equal((await (await fetch(b + "/outcomes", { headers })).json()).rows[0].passed, 1);
    const id = randomUUID();
    const rpc = (op, amount) =>
      fetch(url, {
        method: "POST",
        headers: { authorization: "Bearer " + token },
        body: JSON.stringify({ account: "demo", op, id, amount }),
      });
    assert.equal((await (await rpc("reserve", 300)).json()).accepted, true);
    assert.equal((await (await rpc("reserve", 300)).json()).accepted, false);
    assert.equal((await ask(a)).status, 429);
    for (let i = 0; i < 2; i++) assert.equal((await rpc("settle", 13)).status, 200);
    assert.equal((await rpc("settle", 1)).status, 400);
    assert.equal((await budget(b)).spentMicros, 27);
  },
);
