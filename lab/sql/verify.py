"""Evaluate a bounded read-only query against two snapshots. Python 3.11+."""
import json
import sqlite3
import sys
from collections import Counter, defaultdict
from itertools import groupby
from pathlib import Path
from statistics import median_low

def expected(rows):
    # Independent Python reducers are the oracle, never a second model.
    revisions = sorted({r for r, *_ in rows})
    by_rev = defaultdict(dict)
    by_path = defaultdict(dict)
    dirs = Counter()
    for r, path, a, d in rows:
        by_rev[r][path] = (a,d)
        by_path[path][r] = (a,d)
        if "/" in path:
            dirs[path.split("/")[0]] += a
    totals = {p: sum(a+d for a,d in changes.values()) for p,changes in by_path.items()}
    churn = {r: sum(a+d for a,d in changes.values()) for r,changes in by_rev.items()}
    src = [r for r in revisions if any(p.startswith("src/") for p in by_rev[r])]
    runs = [[n for _,n in group] for _,group in groupby(enumerate(src),lambda v:v[1]-v[0])]
    longest = max(runs, key=len)
    def half(r):
        target = churn[r]
        used = 0
        for n in sorted((a+d for a,d in by_rev[r].values()), reverse=True):
            if target <= 0:
                break
            target -= 2*n
            used += 1
        return used
    return [
        [(len(revisions),)],
        sorted(totals.items(),key=lambda kv:(-kv[1],kv[0]))[:5],
        [(r,len(by_rev[r])) for r in revisions],
        [(sum(p.endswith(".test.ts") for p in by_path),)],
        [(r,) for r in revisions if not any(d for a,d in by_rev[r].values())],
        [(r,sum(a-d for i,_,a,d in rows if i<=r)) for r in revisions],
        sorted((p,min(x),max(x)) for p,x in by_path.items() if len(x)>1),
        [(r,min(by_rev[r],key=lambda p:(-sum(by_rev[r][p]),p))) for r in revisions],
        [(r,sum(min(x)==r for x in by_path.values())) for r in revisions],
        sorted(dirs.items()),
        [(r,sum(a for p,(a,d) in by_rev[r].items() if p.startswith("src/"))) for r in src
         if any(not p.startswith("src/") for p in by_rev[r])],
        sorted((p,) for p,x in by_path.items() if x[min(x)][0]*2>sum(a for a,d in x.values())),
        [(b,churn[b]-churn[a]) for a,b in zip(revisions,revisions[1:])],
        sorted((p,max(b-a for a,b in zip(sorted(x),sorted(x)[1:]))) for p,x in by_path.items() if len(x)>1),
        [(r,median_low([a+d for a,d in by_rev[r].values()])) for r in revisions],
        [(longest[0],longest[-1])],
        [(r,sum(min(x)<=r for x in by_path.values())) for r in revisions],
        [(r,half(r)) for r in revisions]
    ]

FUNCTIONS = set("abs min max avg count sum total cast coalesce ifnull nullif round ceil ceiling floor lower upper substr substring instr length like glob replace trim ltrim rtrim row_number dense_rank rank lag lead first_value last_value ntile".split())

def authorize(op, arg, name, db, source):
    if op == sqlite3.SQLITE_SELECT:
        return sqlite3.SQLITE_OK
    if op == sqlite3.SQLITE_READ and arg == 'edits':
        return sqlite3.SQLITE_OK
    if op == sqlite3.SQLITE_FUNCTION and name.lower() in FUNCTIONS:
        return sqlite3.SQLITE_OK
    return sqlite3.SQLITE_DENY

def evaluate(rows, answers):
    refs = expected(rows)
    db = sqlite3.connect(":memory:", cached_statements=0)
    db.execute("CREATE TABLE edits(rev INTEGER,path TEXT,added INTEGER,removed INTEGER)")
    db.executemany("INSERT INTO edits VALUES (?,?,?,?)",rows)
    db.execute("PRAGMA query_only=ON")
    for limit, n in [(sqlite3.SQLITE_LIMIT_LENGTH,32768),(sqlite3.SQLITE_LIMIT_SQL_LENGTH,4096),
                     (sqlite3.SQLITE_LIMIT_COLUMN,32),(sqlite3.SQLITE_LIMIT_EXPR_DEPTH,40),
                     (sqlite3.SQLITE_LIMIT_COMPOUND_SELECT,8),(sqlite3.SQLITE_LIMIT_ATTACHED,0)]:
        db.setlimit(limit,n)
    db.set_authorizer(authorize)
    result = []
    for item in answers:
        ticks = 0
        def expired():
            nonlocal ticks
            ticks += 1
            return ticks > 1000
        db.set_progress_handler(expired,1000)
        wanted = refs[item["id"]-1]
        try:
            got = db.execute(item["sql"]).fetchmany(len(wanted)+1)
            ok = got == wanted
            mismatch = next((i for i,x in enumerate(wanted) if i>=len(got) or x!=got[i]),len(wanted))
            result.append(dict(passCheck=ok,reason="match" if ok else "different rows",
                               expected=wanted[mismatch:mismatch+1],actual=got[mismatch:mismatch+1]))
        except (sqlite3.Error,ValueError,OverflowError) as exc:
            result.append(dict(passCheck=False, reason=str(exc)[:120]))
    db.close()
    return result

if __name__ == "__main__":
    data = json.loads((Path(__file__).resolve().parents[2]/"fixtures/sql/history.json").read_text())
    inputs = json.load(sys.stdin)
    checks = dict(sample=evaluate([r for r in data if r[0]<=8],inputs))
    if sys.argv[1:] != ["sample"]:
        checks["full"] = evaluate(data,inputs)
    print(json.dumps(checks))
