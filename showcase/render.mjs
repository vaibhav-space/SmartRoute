// Run from the repo root with Chrome, ffmpeg and playwright-core installed.
import { chromium } from "playwright-core";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
const data = JSON.parse(readFileSync("reports/sql.json"));
const {
  cases,
  policies: [a, b, c],
} = data;
const n = cases.length;
assert.deepEqual([n, a.correct, b.correct, c.correct, c.abstain, c.wrong], [18, 15, 15, 16, 1, 1]);
assert.equal(cases[11].choice, 1);
assert.equal(cases[12].choice, null);
assert.equal(cases[13].choice, 0);
const savings = Math.round(100 * (1 - c.costMicros / b.costMicros));
const head = (tag, title, subtitle) => `<small>${tag}</small><h1>${title}</h1><p>${subtitle}</p>`;
const row = (k, v, cls = "") => `<div class="row"><span>${k}</span><b class="${cls}">${v}</b></div>`;
const box = (content) => `<article>${content}</article>`;
const badge = (title, s, cls) =>
  `<div class="badge ${cls}"><strong>${title}</strong><div>${s}</div></div>`;
const dots = (states) =>
  `<div class="dots">${states.map((s, i) => `<i class="${s}">${String(i + 1).padStart(2, "0")}</i>`).join("")}</div>`;
const map = dots(
  cases.map((t) =>
    t.choice === null
      ? "mute"
      : !t.attempts[t.choice].full.passCheck
        ? "red"
        : t.choice === 1
          ? "purple"
          : "lime",
  ),
);
const slides = [
  head(
    "01  /  The experiment",
    "Two Gemini models.<br>Same score.<br><em>Different mistakes.</em>",
    "I asked both to write SQL about my Git history. Each got 15 of 18 questions right.",
  ) +
    box(
      ["3.1", "3.5"]
        .map(
          (v, j) =>
            `<div class="mini">Gemini ${v} Flash-Lite</div>` +
            dots(cases.map((t) => (t.attempts[j].full.passCheck ? "lime" : "red"))),
        )
        .join(""),
    ) +
    '<p class="end">Could a router do better?</p>',
  head(
    "02  /  Question 12",
    "Valid SQL.<br><em>Wrong rows.</em>",
    "The cheaper query missed files that appeared only once. SmartRoute checked the first eight revisions before accepting it.",
  ) +
    box(
      '<div class="mini">First row · sample database</div>' +
        row("Expected", ".github/workflows/ci.yml", "lime") +
        row("3.1 Flash-Lite", "No rows", "red") +
        row("3.5 Flash-Lite", "Match", "lime"),
    ) +
    badge("↗ Recovered", "The second query also passed on all 17 revisions.", "purple"),
  head(
    "03  /  Question 13",
    "Both queries<br><em>made the same error.</em>",
    "The task was to calculate the change in code churn between revisions. Both queries dropped the first revision too early.",
  ) +
    box(
      '<div class="mini">Revision 2 · change in churn</div>' +
        row("Expected", "−2,603", "lime") +
        row("3.1 Flash-Lite", "NULL", "red") +
        row("3.5 Flash-Lite", "NULL", "red"),
    ) +
    badge("Stopped", "Both attempts failed. No answer was served.", "mute"),
  head(
    "04  /  Question 14",
    "The check itself<br><em>missed a bug.</em>",
    "Find the longest gap between edits to each file. The sample contained no repeated paths.",
  ) +
    box(
      '<div class="mini">3.1 Flash-Lite · first missing result</div>' +
        row("8 revisions", "Empty = empty", "lime") +
        row("17 revisions", "Missing row", "red") +
        "<pre>.github/workflows/ci.yml    gap 16</pre>",
    ) +
    badge(
      "False acceptance",
      "The query passed on a sample that never exercised the tricky case.",
      "red",
    ),
  head(
    "05  /  Measured replay",
    "<em>16 of 18</em> correct.<br>One wrong. One skip.",
    "SmartRoute tried 3.1 Flash-Lite first and called 3.5 Flash-Lite only twice in replay.",
  ) +
    box(
      map +
        row("Estimated spend", "−" + savings + "%", "lime") +
        row("Median provider time", "1.69 → 2.29 s", "purple") +
        '<div class="mini">Compared with always using 3.5 Flash-Lite</div>',
    ) +
    '<p class="end">Replay all 36 answers offline.</p>',
];
const css = `
*{box-sizing:border-box}body{margin:0;background:#101219;color:#f7f8fa;font-family:Arial,sans-serif;letter-spacing:-1px;--g:#c3f683;--p:#c7b6ff;--r:#ff997e}
main{position:relative;padding:64px 70px;height:1350px;background:radial-gradient(ellipse at 100% 0%,#25233c 0%,transparent 44%)}
header,footer,.row{display:flex;align-items:center;justify-content:space-between}
header{font-size:43px;font-weight:700;letter-spacing:-2px;border-bottom:2px solid #393b49;padding-bottom:36px;margin-bottom:60px}
header span{display:flex;align-items:center;gap:18px}header b{color:var(--g);font:24px Menlo;letter-spacing:1px}small{color:var(--p);font:26px Menlo;letter-spacing:2px;text-transform:uppercase}
h1{font-size:86px;line-height:1.02;letter-spacing:-5px;margin:26px 0 28px}em,.lime{color:var(--g);font-style:normal}.red{color:var(--r)}.purple{color:var(--p)}.mute{color:#ced2df}
p{font-size:38px;color:#c5c9d8;line-height:1.28;margin:0 0 36px;letter-spacing:-.7px}
article{border:2px solid #36394b;background:#191d29;padding:25px 32px;border-radius:28px}
.mini{font-size:29px;color:#bcc0d1;padding:8px 0;letter-spacing:0}
.row{border-top:1px solid #3a3e4d;padding:20px 0;font-size:36px}
.row b,pre{font:30px Menlo;letter-spacing:-1px}pre{margin:14px 0;background:#101219;padding:18px;border-radius:10px}
.dots{display:grid;grid-template-columns:repeat(9,1fr);gap:9px;padding:9px 0 14px}
i{font:26px Menlo;background:color-mix(in srgb,currentColor 11%,transparent);text-align:center;border-bottom:4px solid;border-radius:6px;padding:9px 0}
.badge{margin-top:35px;padding-left:26px;border-left:6px solid;font-size:42px;line-height:1.17}
.badge div{font-size:34px;margin-top:10px;color:#d9dbe4;line-height:1.22}
.end{color:#fff;font-size:43px;margin-top:36px;letter-spacing:-1.6px}
footer{position:absolute;bottom:60px;left:70px;right:70px;color:#aeb3c6;font:24px Menlo;letter-spacing:-.4px}
#progress{position:absolute;height:6px;bottom:0;left:0;background:var(--g)}
`;
const dir = mkdtempSync(join(tmpdir(), "sr-video-"));
const browser = await chromium.launch({ channel: "chrome" });
try {
  const p = await browser.newPage({ viewport: { width: 1080, height: 1350 } });
  const logo = readFileSync("lab/sql/template.html", "utf8")
    .match(/<svg.*?<\/svg>/)[0]
    .replace("<svg", '<svg width="56"');
  let frame = 0;
  for (const [k, slide] of slides.entries()) {
    await p.setContent(
      `<!doctype html><style>${css}</style><main><header><span>${logo}SmartRoute</span><b>SQL REPLAY  /  0${k + 1}</b></header><section>${slide}</section><footer>github.com/vaibhav-space/SmartRoute<span>Gemini · 18 tasks</span></footer><div id="progress"></div></main>`,
    );
    const space = await p.evaluate(
      () =>
        document.querySelector("footer").getBoundingClientRect().top -
        document.querySelector("section").getBoundingClientRect().bottom,
    );
    console.log(k, space);
    assert.ok(space > 8);
    if (!k) await p.screenshot({ path: "showcase/cover.png" });
    const duration = [5, 6, 6, 7, 6][k];
    for (let j = 0; j < duration * 12; j++) {
      await p.evaluate(
        ({ j, frame }) => {
          const items = document.querySelectorAll("section > *, .row");
          items.forEach((e, i) => {
            const t = 1 - Math.pow(1 - Math.max(0, Math.min(1, (j - i * 1.5 + 1) / 6)), 3);
            e.style.transform = "translateY(" + (1 - t) * 20 + "px)";
            e.style.opacity = t;
          });
          document.querySelectorAll("i").forEach((e, i) => {
            e.style.opacity = Math.min(1, Math.max(0, (j - 5 - i * 0.28) / 4));
          });
          document.getElementById("progress").style.width = ((frame + 1) / 360) * 100 + "%";
        },
        { j, frame },
      );
      await p.screenshot({
        path: join(dir, String(frame++).padStart(4, "0") + ".jpg"),
        quality: 94,
        type: "jpeg",
      });
    }
  }
  execFileSync("ffmpeg", [
    "-v",
    "error",
    "-y",
    "-framerate",
    "12",
    "-i",
    join(dir, "%04d.jpg"),
    "-vf",
    "fps=24,format=yuv420p",
    "-c:v",
    "libx264",
    "-crf",
    "17",
    "-movflags",
    "+faststart",
    "showcase/smartroute.mp4",
  ]);
} finally {
  await browser.close();
  rmSync(dir, { recursive: true, force: true });
}
