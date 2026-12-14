import { chmod } from "node:fs/promises";
import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts", "src/cli.ts"],
  format: ["esm"],
  dts: true,
  clean: true,
  onSuccess: async () => { await chmod("dist/cli.js", 0o755); },
  sourcemap: true,
  target: "node20",
  splitting: false,
});
