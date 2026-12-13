#!/usr/bin/env node
const [cmd, ...args] = process.argv.slice(2);
if (cmd === "replay") {
  const { run } = await import("../lab/replay.mjs");
  run(args);
} else if (cmd === "serve") {
  const { start } = await import("../lab/gateway.mjs");
  start();
} else {
  if (cmd === "--help" || cmd === "-h")
    console.log(
      "  smartroute replay [simulation|file.jsonl] [output-prefix] [quality-floor] [model1,model2,...]\n  smartroute serve",
    );
  await import("../dist/cli.js");
}
