// Only this executable needs Node 22.13+ with node:sqlite.
import { DatabaseSync } from "node:sqlite";
import { createServer } from "node:http";
import { timingSafeEqual, createHash } from "node:crypto";
import { readFileSync } from "node:fs";
const valid = (n) => Number.isSafeInteger(n) && n >= 0 && n <= 1e12;
const digest = (s) => createHash("sha256").update(s).digest();
export function ledger({ path, token, limits }) {
  if (
    !path ||
    !token ||
    token.trim() !== token ||
    !limits ||
    !Object.keys(limits).length ||
    Object.values(limits).some((n) => !valid(n))
  )
    throw Error("Expected ledger path, token and limits in microdollars");
  const db = new DatabaseSync(path);
  db.exec(`PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
 CREATE TABLE IF NOT EXISTS outcomes(account TEXT,trace TEXT,model TEXT,task TEXT,passed INTEGER,PRIMARY KEY(account,trace));
 CREATE INDEX IF NOT EXISTS outcomes_by_task ON outcomes(account,task,model,passed);
 CREATE TABLE IF NOT EXISTS attempts(account TEXT,id TEXT,reserve INTEGER NOT NULL,charge INTEGER,known INTEGER,PRIMARY KEY(account,id));
 CREATE TABLE IF NOT EXISTS balances(account TEXT PRIMARY KEY,attempts INTEGER DEFAULT 0,spentMicros INTEGER DEFAULT 0,reservedMicros INTEGER DEFAULT 0,unknownUsage INTEGER DEFAULT 0,overruns INTEGER DEFAULT 0);
 CREATE TRIGGER IF NOT EXISTS hold AFTER INSERT ON attempts BEGIN
 INSERT INTO balances(account,attempts,reservedMicros) VALUES(NEW.account,1,NEW.reserve)
 ON CONFLICT(account) DO UPDATE SET attempts=attempts+1,reservedMicros=reservedMicros+NEW.reserve;
 END;
 CREATE TRIGGER IF NOT EXISTS settle AFTER UPDATE OF charge ON attempts WHEN OLD.charge IS NULL BEGIN
 UPDATE balances SET spentMicros=spentMicros+NEW.charge,reservedMicros=reservedMicros-NEW.reserve,
 unknownUsage=unknownUsage+(NEW.known=0),overruns=overruns+(NEW.charge>NEW.reserve) WHERE account=NEW.account;
 END;`);
  // Old ratings have no reliable difficulty. Retain them for audit only.
  if (
    !db
      .prepare("PRAGMA table_info(outcomes)")
      .all()
      .some((c) => c.name === "scope")
  )
    db.exec("ALTER TABLE outcomes ADD COLUMN scope TEXT NOT NULL DEFAULT ''");
  db.exec("CREATE INDEX IF NOT EXISTS outcomes_by_scope ON outcomes(account,scope,task,model,passed)");
  const select = db.prepare("SELECT * FROM attempts WHERE account=? AND id=?");
  const totals = db.prepare(
    "SELECT attempts,spentMicros,reservedMicros,unknownUsage,overruns FROM balances WHERE account=?",
  );
  const insert = db.prepare("INSERT INTO attempts(account,id,reserve) VALUES(?,?,?)");
  const update = db.prepare("UPDATE attempts SET charge=?,known=? WHERE account=? AND id=?");
  const rate = db.prepare(
    "INSERT OR IGNORE INTO outcomes(account,trace,model,task,passed,scope) VALUES (?,?,?,?,?,?)",
  );
  const query =
    "SELECT model,task as taskType,scope,count(*) samples,sum(passed) passed FROM outcomes WHERE account=? ";
  const group = " GROUP BY scope,task,model ORDER BY scope,task,model";
  const read = db.prepare(query + group);
  const subset = db.prepare(query + "AND scope=?" + group);
  function run({ account, op, id, amount }) {
    if (typeof account !== "string" || !Object.hasOwn(limits, account)) throw Error();
    if (op === "outcomes")
      return { rows: id === undefined ? read.all(account) : subset.all(account, id) };
    if (op === "feedback") {
      if (
        !/^[a-f0-9]{32}$/.test(id) ||
        typeof amount?.passed !== "boolean" ||
        typeof amount.model !== "string" ||
        typeof amount.taskType !== "string" ||
        (amount.scope !== undefined && (typeof amount.scope !== "string" || amount.scope.length > 200))
      )
        throw Error();
      return {
        accepted:
          rate.run(account, id, amount.model, amount.taskType, Number(amount.passed), amount.scope ?? "")
            .changes === 1,
      };
    }
    const limitMicros = limits[account];
    const summary = totals.get(account) ?? {
      attempts: 0,
      spentMicros: 0,
      reservedMicros: 0,
      unknownUsage: 0,
      overruns: 0,
    };
    const remainingMicros = Math.max(0, limitMicros - summary.spentMicros - summary.reservedMicros);
    if (op === "snapshot") return { ...summary, limitMicros, remainingMicros };
    if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id)) throw Error();
    const prior = select.get(account, id);
    if (op === "reserve") {
      if (!valid(amount)) throw Error();
      // A replayed reservation must never authorize a second dispatch.
      if (prior || amount > remainingMicros) return { accepted: false };
      insert.run(account, id, amount);
      return { accepted: true };
    }
    if (op !== "settle" || !prior || !(amount === null || valid(amount))) throw Error();
    const charge = amount ?? prior.reserve,
      known = Number(amount !== null);
    if (prior.charge === null) update.run(charge, known, account, id);
    else if (prior.charge !== charge || prior.known !== known) throw Error();
    return { charge };
  }
  const server = createServer(async (req, res) => {
    res.setHeader("content-type", "application/json");
    if (
      req.method !== "POST" ||
      req.url !== "/ledger" ||
      !timingSafeEqual(digest(req.headers.authorization ?? ""), digest("Bearer " + token))
    ) {
      res.writeHead(403);
      res.end("{}");
      return;
    }
    try {
      let raw = "";
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 2048) throw Error();
      }
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = run(JSON.parse(raw));
        db.exec("COMMIT");
        res.end(JSON.stringify(result));
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    } catch {
      res.writeHead(400);
      res.end("{}");
    }
  });
  server.once("close", () => db.close());
  return server;
}
export function start(file) {
  const config = JSON.parse(readFileSync(file, "utf8"));
  const server = ledger({ ...config, token: process.env.SMARTROUTE_LEDGER_TOKEN });
  server.listen(config.port ?? 8788, config.host ?? "127.0.0.1", () =>
    console.log("SmartRoute ledger", server.address()),
  );
}
