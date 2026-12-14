## Explore three recorded Gemini requests

Download **SmartRoute.html** and open it locally. Inspect a real provider outage, a first-attempt success, and a calculation where both models failed the check. The page works offline and can load your own run.local.json from `npm run live`.

- **live.json** contains the recorded requests and attempt receipts.
- **sql.html** lets you inspect all 18 SQL questions, including a false acceptance.
- **smartroute-0.8.0.tgz** installs with `npm install ./smartroute-0.8.0.tgz`.
- **SHA256SUMS** lists the file hashes.

This release adds overload protection, authenticated readiness checks, graceful gateway shutdown and a two-model verification demo. It also includes MCP tools, model discovery, shared SQLite budgets and outcome-based routing. Node 22.13+ supports the complete demo. The coordinator is a single primary and a hard crash can leave funds reserved.

[Setup and evaluation](https://github.com/vaibhav-space/SmartRoute/blob/v0.8.0/README.md) · [Operational limits](https://github.com/vaibhav-space/SmartRoute/blob/v0.8.0/GATEWAY.md)
