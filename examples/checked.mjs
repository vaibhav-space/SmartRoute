// Bring a deterministic application check. No model can decide whether an ID exists.
import { createGateway } from "smartroute/gateway";
import { readFileSync } from "node:fs";
const config = JSON.parse(readFileSync(new URL("./providers.json", import.meta.url)));
const known = new Set(["AB-102", "AB-105"]);
const server = createGateway({
  ...config,
  requiredCheck: "knownOrder",
  checks: {
    knownOrder({ message }) {
      try {
        return known.has(JSON.parse(message.content).orderId) ? "accept" : "retry";
      } catch {
        return "retry";
      }
    },
  },
});
server.listen(8787, "127.0.0.1", () => console.log("Checked gateway listening on 127.0.0.1:8787"));
