// One local SQLite file shared by gateway workers. The caller owns the connection.
// Keep the lock only for a single verdict. Never run a provider call in a transaction.
import { createHmac } from "node:crypto";

export function sqliteEvidence({ database: db, namespace, secret }, client, check, allow) {
  if (
    typeof namespace !== "string" ||
    !/^[\w.-]{1,100}$/.test(namespace) ||
    typeof client !== "string" ||
    !client ||
    typeof secret !== "string" ||
    secret.length < 32
  )
    throw Error("Invalid context storage scope or secret");
  const scope = createHmac("sha256", secret)
    .update(JSON.stringify([namespace, client, check]))
    .digest("hex");
  db.exec(`
    CREATE TABLE IF NOT EXISTS sr_context_pairs_v1 (
      scope TEXT NOT NULL, digest TEXT NOT NULL, verdicts TEXT NOT NULL,
      UNIQUE(scope, digest)
    );
    CREATE INDEX IF NOT EXISTS sr_context_scope_v1 ON sr_context_pairs_v1(scope);
    CREATE TABLE IF NOT EXISTS sr_context_stats_v1 (
      scope TEXT NOT NULL, model TEXT NOT NULL, cohort TEXT NOT NULL, strategy TEXT NOT NULL,
      pairs INTEGER NOT NULL, passed INTEGER NOT NULL, fullPassed INTEGER NOT NULL,
      regressions INTEGER NOT NULL, saved REAL NOT NULL,
      PRIMARY KEY(scope, model, cohort, strategy)
    );
  `);
  const rows = db.prepare(`SELECT model, cohort AS "group", strategy, pairs, passed, fullPassed,
    regressions, saved FROM sr_context_stats_v1 WHERE scope = ?`);
  const get = db.prepare("SELECT verdicts FROM sr_context_pairs_v1 WHERE scope = ? AND digest = ?");
  const put = db.prepare(`INSERT INTO sr_context_pairs_v1 VALUES (?, ?, ?)
    ON CONFLICT(scope,digest) DO UPDATE SET verdicts=excluded.verdicts`);
  const trim = db.prepare(`DELETE FROM sr_context_pairs_v1 WHERE rowid IN
    (SELECT rowid FROM sr_context_pairs_v1 WHERE scope = ? ORDER BY rowid DESC LIMIT -1 OFFSET 512)`);
  const add = db.prepare(`INSERT INTO sr_context_stats_v1 VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)
    ON CONFLICT(scope,model,cohort,strategy) DO UPDATE SET pairs=pairs+1,
    passed=passed+excluded.passed, fullPassed=fullPassed+excluded.fullPassed,
    regressions=regressions+excluded.regressions, saved=saved+excluded.saved`);
  return {
    digestKey: createHmac("sha256", secret).update(scope).digest(),
    rows: () =>
      rows
        .all(scope)
        .filter((r) => allow.includes(r.model))
        .map((r) => ({ ...r })),
    record(hash, model, group, applied, passed, saving) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const previous = get.get(scope, hash);
        const pair = previous ? JSON.parse(previous.verdicts) : {};
        if (!pair[applied]) {
          pair[applied] = { passed, saving };
          for (const strategy of ["local", "semantic"]) {
            const short = pair[strategy];
            if (!short || !pair.full || (applied !== "full" && applied !== strategy)) continue;
            add.run(
              scope,
              model,
              group,
              strategy,
              +short.passed,
              +pair.full.passed,
              +(pair.full.passed && !short.passed),
              short.saving,
            );
          }
          put.run(scope, hash, JSON.stringify(pair));
          if (!previous) trim.run(scope);
        }
        db.exec("COMMIT");
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
}
