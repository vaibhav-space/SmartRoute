#!/usr/bin/env node
const [cmd, ...args] = process.argv.slice(2);
if (cmd === "mcp") {
  (await import("../lab/mcp.mjs")).start(args);
} else if (cmd === "discover") {
  await (await import("../lab/discover.mjs")).command(args);
} else if (cmd === "ledger") {
  (await import("../lab/ledger.mjs")).start(args[0]);
} else if (cmd === "sql") {
  const { run } = await import("../lab/sql/audit.mjs");
  await run(args);
} else if (cmd === "sql-live") {
  const { live } = await import("../lab/sql/live.mjs");
  console.log(JSON.stringify(await live(Number(args[0])), null, 2));
} else if (cmd === "replay") {
  const { run } = await import("../lab/replay.mjs");
  run(args);
} else if (cmd === "serve") {
  const { start } = await import("../lab/gateway.mjs");
  await start(args);
} else {
  if (cmd === "--help" || cmd === "-h")
    console.log(
      "  smartroute sql [output-prefix] (Python 3.11+)\n  smartroute sql-live <question-number> (paid, GEMINI_API_KEY)\n  smartroute replay [simulation|file.jsonl] [output-prefix] [quality-floor] [model1,model2,...]\n  smartroute serve [--config FILE | --local MODEL | --gemini | --discover [BASE_URL]]\n  smartroute discover [BASE_URL] [openai|ollama] [KEY_ENV]\n  smartroute ledger FILE (Node 22.13+)\n  smartroute mcp [--allow-inference] [--allow-feedback]",
    );
  await import("../dist/cli.js");
}
