import { randomUUID } from "node:crypto";
export class LedgerUnavailable extends Error {}
export function shared(spec, env) {
  const url = new URL(spec.url);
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
    throw Error("Use HTTPS or literal loopback for ledger");
  const token = env[spec.keyEnv ?? "SMARTROUTE_LEDGER_TOKEN"];
  if (!token || typeof spec.account !== "string" || !spec.account)
    throw Error("Missing ledger credentials or account");
  async function rpc(op, id, amount) {
    try {
      const res = await fetch(url, {
        method: "POST",
        signal: AbortSignal.timeout(3000),
        redirect: "error",
        headers: { authorization: "Bearer " + token, "content-type": "application/json" },
        body: JSON.stringify({ op, id, account: spec.account, amount }),
      });
      if (!res.ok) throw Error();
      return await res.json();
    } catch {
      throw new LedgerUnavailable();
    }
  }
  return {
    async outcomes(scope) {
      return (await rpc("outcomes", scope)).rows;
    },
    feedback({ traceId, model, taskType, profile }, passed) {
      return rpc("feedback", traceId, { model, taskType, scope: profile.scope, passed });
    },
    async snapshot() {
      const r = await rpc("snapshot");
      if (!Number.isSafeInteger(r.remainingMicros) || r.remainingMicros < 0)
        throw new LedgerUnavailable();
      return r;
    },
    async reserve(amount) {
      const id = randomUUID();
      const r = await rpc("reserve", id, amount);
      if (r.accepted === false) return null;
      if (r.accepted !== true) throw new LedgerUnavailable();
      return async (target, usage) => {
        const input = usage?.prompt_tokens,
          output = usage?.completion_tokens;
        const cost = [input, output].every((n) => Number.isSafeInteger(n) && n >= 0)
          ? Math.ceil(input * target.inputPrice + output * target.outputPrice)
          : null;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const receipt = await rpc("settle", id, cost);
            if (receipt.charge === (cost ?? amount)) return receipt.charge;
          } catch {}
        }
        // Unknown settlement leaves the full reservation locked at the coordinator.
        return amount;
      };
    },
  };
}
