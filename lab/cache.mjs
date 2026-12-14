import { createHash } from "node:crypto";

// Separate instances per client. Keep only digests of requests. Successful
// responses are application data: retention requires both host and caller opt-in.
export function responseCache(seconds, now = Date.now) {
  if (seconds === undefined || seconds === 0) return;
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 600)
    throw Error("cacheSeconds must be 0–600");
  const entries = new Map(),
    active = new Map();
  function remove(key) {
    const item = entries.get(key);
    if (item) clearTimeout(item.timer);
    entries.delete(key);
  }
  return (parameters) => {
    const key = createHash("sha256").update(JSON.stringify(parameters)).digest("hex");
    const hit = entries.get(key);
    if (hit && hit.until > now()) {
      entries.delete(key);
      entries.set(key, hit);
      return { state: "hit", value: hit.value };
    }
    remove(key);
    if (active.has(key)) return { state: "joined", pending: active.get(key) };
    if (active.size >= 128) return { state: "busy" };
    let finish;
    active.set(
      key,
      new Promise((resolve) => {
        finish = resolve;
      }),
    );
    return {
      state: "miss",
      complete(value) {
        if (!finish) return;
        active.delete(key);
        finish(value);
        finish = null;
        if (!value || Buffer.byteLength(JSON.stringify(value)) > 65536) return;
        if (entries.size >= 64) remove(entries.keys().next().value);
        const timer = setTimeout(() => remove(key), seconds * 1000);
        timer.unref();
        entries.set(key, { value, until: now() + seconds * 1000, timer });
      },
    };
  };
}
