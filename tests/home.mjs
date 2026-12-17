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
  await page.setViewportSize({ width: 1440, height: 770 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.evaluate(() => document.fonts.ready);
  assert.equal(await page.locator("video,#pause,.playIcon").count(), 0);
  assert.deepEqual(
    await page.evaluate(() =>
      Array.from(document.links, (a) => a.getAttribute("href")).filter(
        (h) =>
          /[<>\s"]/.test(h) ||
          (h.startsWith("#") && h.length > 1 && !document.getElementById(h.slice(1))),
      ),
    ),
    [],
  );
  await page.screenshot({ path: "/tmp/sr-landing.png", animations: "disabled" });
  await page.click("#expand");
  assert.ok(await page.isVisible("#layers"));
  await page.click("#expand");
  assert.ok(await page.isHidden("#layers"));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.click(".menu");
  assert.ok(await page.isVisible("nav .links"));
  await page.keyboard.press("Escape");
  assert.ok(await page.isHidden("nav .links"));
  await page.setViewportSize({ width: 1440, height: 770 });
  const stages = [
    "Adaptive routing",
    "Ambiguous request",
    "Application check",
    "Budgeted fallback",
    "Verified result",
  ];
  for (const [width, height] of [
    [1440, 800],
    [390, 844],
    [320, 568],
    [812, 375],
  ]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => scrollTo(0, 0));
    await page.click(".follow");
    const chapter = page.locator(".chapter[aria-hidden=false]");
    await chapter.waitFor();
    for (const i of [1, 2, 3, 4, 5, 3, 1]) {
      await page.evaluate(
        (i) =>
          scrollTo(
            0,
            document.querySelector("#journey").offsetTop +
              (document.querySelector(".distance").offsetHeight * i) / 5.4,
          ),
        i,
      );
      await page.waitForFunction(
        (title) =>
          document.querySelector(".chapter[aria-hidden=false] small")?.innerText.includes(title),
        stages[i - 1],
        { timeout: 2000 },
      );
      assert.ok(await page.isVisible("#layers"));
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
      assert.ok(await chapter.evaluate((el) => el.getBoundingClientRect().bottom <= innerHeight));
    }
  }
  await page.setViewportSize({ width: 1440, height: 770 });
  await page.evaluate(() => scrollTo(0, 0));
  await page.locator('header a[href="#start"]').click();
  assert.equal(new URL(page.url()).hash, "#start");
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async (value) => (window.copied = value) },
    }),
  );
  await page.click("#copy");
  assert.equal(
    await page.evaluate(() => window.copied),
    "git clone https://github.com/vaibhav-space/SmartRoute.git\ncd SmartRoute\nnpm ci\nnpm run fleet",
  );
  await page.evaluate(() => scrollTo(0, 0));
  await page.locator('header .btn[href="#demo"]').click();
  assert.equal(new URL(page.url()).hash, "#demo");
  assert.equal(await page.locator("nav").count(), 1);
  assert.equal(await page.innerText("#state"), "Answer withheld");
  const { cases } = await import("../experiments/launch/cases.mjs");
  const runs = ["pool", "remaining"]
    .flatMap((name) => JSON.parse(readFileSync("reports/launch/" + name + ".json")).runs)
    .sort((a, b) => a.i - b.i);
  assert.deepEqual(
    JSON.parse(await page.textContent("#validation")),
    runs.map(({ i, spent, attempts }) => ({
      prompt: cases[i].prompt,
      kind: cases[i].kind,
      spent,
      steps: attempts.map(({ model, outcome }) => [model.split("-")[1], outcome]),
    })),
  );
  for (const [status, count] of Object.entries({ passed: 28, recovered: 4, withheld: 8 })) {
    const cells = page.locator("#matrix ." + status);
    assert.equal(await cells.count(), count);
    await cells.first().click();
    assert.match(await page.innerText("#sample"), new RegExp(status));
  }
  for (const width of [1440, 1024, 900, 830, 820, 801, 390, 320]) {
    await page.setViewportSize({ width, height: 960 });
    for (const i of [0, 1, 2]) {
      await page.locator("#tabs button").nth(i).click();
      assert.equal(
        await page.locator("#state").textContent(),
        ["Recovered and verified", "Verified on first attempt", "Answer withheld"][i],
      );
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    }
  }
  await page.click(".bottom summary");
  assert.match(await page.textContent("#receipt"), /check_rejected/);
  await page.click(".tools summary");
  await page.setInputFiles("#upload", "package.json");
  await page.waitForSelector("#error:not(:empty)");
  await page.setInputFiles("#upload", "reports/live.json");
  await page.waitForSelector("#source:text('Imported run')");
  await page.click("#reset");
  assert.match(await page.textContent("#source"), /Gemini recording/);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.evaluate(() => {
    document.documentElement.style.scrollBehavior = "auto";
    scrollTo(
      0,
      document.querySelector("#journey").offsetTop +
        document.querySelector(".distance").offsetHeight * 0.95,
    );
  });
  await page.click("#inspectStory");
  assert.ok(await page.isVisible("#caseFile"));
  assert.deepEqual(
    JSON.parse(await page.innerText("#caseFile pre")),
    JSON.parse(readFileSync("reports/launch/pool.json")).runs.find((run) => run.i === 2),
  );
  await page.keyboard.press("Escape");
  await page.click("#policy button:last-child");
  assert.match(await page.innerText("#decision"), /Gemini 3.1 first/);
  assert.ok(await page.isVisible("#switchboard.active"));
  await page.click("#policy button:first-child");
  assert.match(await page.innerText("#decision"), /Gemini 3.5 first/);
  assert.deepEqual(errors, []);
} finally {
  await browser.close();
}
