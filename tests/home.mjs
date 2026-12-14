import { chromium } from "playwright-core";
import { pathToFileURL } from "node:url";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  const page = await browser.newPage();
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("request", (req) => {
    if (!req.url().startsWith("file:")) errors.push(req.url());
  });
  await page.goto(pathToFileURL("index.html").href);
  assert.deepEqual(
    JSON.parse(await page.locator("#recording").textContent()),
    JSON.parse(readFileSync("reports/live.json")),
  );
  for (const width of [1440, 900, 390, 320]) {
    await page.setViewportSize({ width, height: 960 });
    for (const i of [0, 1, 2]) {
      await page.locator("#tabs button").nth(i).click();
      assert.equal(
        await page.locator("#state").textContent(),
        ["Recovered and verified", "Verified on first attempt", "Answer withheld"][i],
      );
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      if (i === 0 && width === 1440) await page.screenshot({ path: "/tmp/srhome.png" });
    }
  }
  await page.click("summary");
  assert.match(await page.textContent("#receipt"), /check_rejected/);
  await page.setInputFiles("#upload", "package.json");
  await page.waitForSelector("#error:not(:empty)");
  await page.setInputFiles("#upload", "reports/live.json");
  await page.waitForSelector("#source:text('Imported run')");
  await page.click("#reset");
  assert.match(await page.textContent("#source"), /Gemini recording/);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
