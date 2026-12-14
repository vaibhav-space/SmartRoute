import { readFileSync } from "node:fs";
export function render(data) {
  return readFileSync(new URL("./template.html", import.meta.url), "utf8").replace("/*REPORT*/", () =>
    JSON.stringify(data).replaceAll("<", "\\u003c"),
  );
}
