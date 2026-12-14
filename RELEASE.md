## Explore SmartRoute offline

Download **SmartRoute.html** and open it locally. The redesigned landing page includes a routing diagram, a copyable quickstart, and the measured cost of verification on 18 SQL tasks. Inspect a real provider outage, a first-attempt success, and a calculation where both models failed the check. The page works offline and can load your own run.local.json from `npm run live`.

- **live.json** contains the recorded requests and attempt receipts.
- **sql.html** lets you inspect all 18 SQL questions, including a false acceptance.
- **smartroute-0.8.1.tgz** installs with `npm install ./smartroute-0.8.1.tgz`.
- **SHA256SUMS** lists the file hashes.

The gateway behavior is unchanged from v0.8.0. Use Node 22.13+ for the full command-line demo.

[Setup and evaluation](https://github.com/vaibhav-space/SmartRoute/blob/v0.8.1/README.md) · [Operational limits](https://github.com/vaibhav-space/SmartRoute/blob/v0.8.1/GATEWAY.md)
