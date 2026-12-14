import { expect, it, vi } from "vitest";
import { runCascade } from "./index.js";
function config() {
  return {
    candidates: ["a", "a", "b"],
    maxAttempts: 2,
    budgetMicros: 9,
    reserveMicros: (m: string) => (m === "a" ? 3 : 7),
    invoke: vi.fn(async (model: string) => ({ value: model, costMicros: model === "a" ? 2 : 6 })),
    verify: (value: string) => ({ pass: value === "b", reason: "contract" }),
  };
}
it("counts both attempts and skips duplicates", async () => {
  const c = config();
  expect(await runCascade(c)).toMatchObject({ ok: true, value: "b", spentMicros: 8 });
  expect(c.invoke).toHaveBeenCalledTimes(2);
});
it("stops after the first verified result", async () => {
  const c = config();
  expect(await runCascade({ ...c, verify: () => ({ pass: true, reason: "valid" }) })).toMatchObject({
    ok: true,
    value: "a",
    spentMicros: 2,
  });
  expect(c.invoke).toHaveBeenCalledTimes(1);
});
it("reserves before spending and never leaks rejected answers", async () => {
  const c = config();
  const r = await runCascade({ ...c, budgetMicros: 8 });
  expect(r).toMatchObject({ ok: false, reason: "budget", spentMicros: 2 });
  expect(r).not.toHaveProperty("value");
  expect(c.invoke).toHaveBeenCalledTimes(1);
});
it("enforces exhaustion and reports overruns", async () => {
  expect(await runCascade({ ...config(), maxAttempts: 1 })).toMatchObject({
    ok: false,
    reason: "exhausted",
  });
  expect(await runCascade({ ...config(), reserveMicros: () => 1 })).toMatchObject({
    ok: false,
    reason: "overrun",
    spentMicros: 2,
  });
});
it("never retries refusals, cancellations or uncertain charges", async () => {
  const c = config();
  expect(
    await runCascade({
      ...c,
      invoke: async () => ({ value: "blocked", terminal: true, costMicros: 1 }),
    }),
  ).toMatchObject({ ok: false, reason: "terminal" });
  await expect(runCascade({ ...c, signal: AbortSignal.abort() })).rejects.toThrow();
  expect(c.invoke).not.toHaveBeenCalled();
  c.invoke.mockRejectedValueOnce(Error("interrupted"));
  await expect(runCascade(c)).rejects.toThrow("interrupted");
  expect(c.invoke).toHaveBeenCalledTimes(1);
});
it("rejects invalid costs", async () => {
  await expect(runCascade({ ...config(), budgetMicros: NaN })).rejects.toThrow();
});
