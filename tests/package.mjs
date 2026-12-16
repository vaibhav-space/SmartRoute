import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";

const dir = mkdtempSync(join(tmpdir(), "smartroute-install-"));
try {
  const [archive] = JSON.parse(execFileSync("npm", ["pack", "--json", "--pack-destination", dir]));
  assert.ok(!archive.files.some((f) => f.path.includes("node_modules/") || f.path.endsWith(".onnx")));
  const run = (cmd, ...args) => execFileSync(cmd, args, { cwd: dir, encoding: "utf8" });
  writeFileSync(join(dir, "package.json"), '{"private":true,"type":"module"}');
  run(
    "npm",
    "install",
    "--offline",
    "--ignore-scripts",
    "--no-audit",
    "--no-fund",
    "./" + archive.filename,
  );
  run(
    process.execPath,
    "--input-type=module",
    "-e",
    'import {tryRoute} from "smartroute"; if(typeof tryRoute !== "function") process.exit(1)',
  );
  run(
    process.execPath,
    "--input-type=module",
    "-e",
    'import {createGateway} from "smartroute/gateway"; if(typeof createGateway !== "function") process.exit(1)',
  );
  writeFileSync(
    join(dir, "consumer.mts"),
    `
    import {createGateway,trainPairRouter,contextGate,type GatewayConfig} from "smartroute/gateway";
    import {tryRoute} from "smartroute";
    contextGate([{id:"1",baseline:{passed:true,micros:10},candidate:{passed:true,micros:5}}]);
    const config: GatewayConfig = {
      targets:[{id:"test",baseURL:"http://127.0.0.1:11434/v1",model:"test",preferFor:["chat"],contextWindow:4096,maxOutputTokens:512,inputPrice:0,outputPrice:0}],
      checks:{known:({message})=>message.content ? "accept" : "retry"}
    };
    createGateway(config).close();
    const pair=await trainPairRouter({weak:"small",strong:"big",rows:[],embed:async () => new Float32Array(384)});
    const adaptive:GatewayConfig["adaptive"]={order:["small","big"],pair,mode:"active"}
    void adaptive;
    void tryRoute;
  `,
  );
  run(
    process.execPath,
    join(process.cwd(), "node_modules/typescript/bin/tsc"),
    "--noEmit",
    "--strict",
    "--module",
    "NodeNext",
    "--target",
    "ES2022",
    "--typeRoots",
    join(process.cwd(), "node_modules/@types"),
    "consumer.mts",
  );
  const cli = join(dir, "node_modules/.bin/smartroute");
  assert.ok(JSON.parse(run(cli, "--json", "hello")).model);
  run(cli, "replay", "node_modules/smartroute/fixtures/gemini.jsonl", "fresh");
  assert.equal(readFileSync(join(dir, "fresh.md"), "utf8"), readFileSync("reports/gemini.md", "utf8"));
  run(cli, "sql", "verified");
  assert.deepEqual(
    JSON.parse(readFileSync(join(dir, "verified.json"))),
    JSON.parse(readFileSync("reports/sql.json")),
  );
  console.log("Offline tarball installation, ESM import and CLI replay passed");
} finally {
  rmSync(dir, { recursive: true, force: true });
}
