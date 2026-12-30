import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { openOverlay, test } from "../frontend-tests/browser/overlay-fixture.mjs";
const film = `data:image/webp;base64,${readFileSync(process.env.FILM).toString("base64")}`;
const T = (family, mode, theme = "midnight") => ({ family, mode, theme });
const looks = { "sketch-light": T("sketch", "light"), "sketch-dark": T("sketch", "dark"), "minimal-light": T("minimal", "light"), "minimal-dark": T("minimal", "dark"), "classic-light": T("classic", "system", "porcelain"), "classic-dark": T("classic", "system") };
const DT = 30;
const clip = { x: 198, y: 0, width: 550, height: 484 };
test.use({ deviceScaleFactor: 1.5, viewport: { width: 1000, height: 620 } });
for (const [name, look] of Object.entries(looks)) test(`gif ${name}`, async ({ page }) => {
  test.setTimeout(900000);
  const out = `${process.env.OUT}/${name}`; mkdirSync(out, { recursive: true });
  await page.clock.install();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await openOverlay(page, { x: 270, y: 356, width: 460, height: 48 }, "zh-CN", true, false);
  await page.addStyleTag({ content: `html{background:url("${film}") center/cover} .film-line{position:fixed;left:0;right:0;top:362px;text-align:center;font:600 24px/36px "Yu Gothic UI","Meiryo",sans-serif;color:#fff;text-shadow:0 0 3px #000,0 0 3px #000,0 1px 4px #000;z-index:-1}` });
  await page.evaluate((a) => window.overlayTest.emit("ui-appearance-changed", { ...a, reduceMotion: false }), look);
  await page.waitForTimeout(800);
  let mouse = { x: 720, y: 470 };
  await page.mouse.move(mouse.x, mouse.y);
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now()) + 5000));
  await page.waitForTimeout(300);
  const seek = (dt) => page.evaluate((dt) => {
    for (const a of document.getAnimations()) {
      if (a._over) continue;
      if (a._at === undefined) { a.pause(); a._at = 0; a.currentTime = 0; continue; }
      a._at += dt;
      const end = a.effect.getComputedTiming().endTime;
      if (a._at >= end) { a._over = true; a.finish(); } else a.currentTime = a._at;
    }
  }, dt);
  const log = []; let n = 0, press = 0, mark = "";
  const step = async () => {
    await page.clock.runFor(DT);
    await seek(DT);
    await page.waitForTimeout(12);
    const file = String(n++).padStart(4, "0");
    await page.screenshot({ path: `${out}/${file}.png`, clip, animations: "allow" });
    const state = await page.evaluate(() => { const s = document.getElementById("translation-island"), b = s.getBoundingClientRect(); return { state: s.dataset.state, hidden: s.hidden, w: b.width, h: b.height, x: b.x, y: b.y, faded: document.getElementById("capture-frames").className }; });
    log.push({ file, mouse: { ...mouse }, press: press > 0, mark, ...state }); press = Math.max(0, press - 1); mark = "";
  };
  const run = async (ms) => { for (let t = 0; t < ms; t += DT) await step(); };
  const go = async (x, y, ms = 480) => {
    const from = { ...mouse }, k = Math.round(ms / DT);
    for (let i = 1; i <= k; i++) { const u = i / k, e = u * u * (3 - 2 * u); mouse = { x: from.x + (x - from.x) * e, y: from.y + (y - from.y) * e }; await page.mouse.move(mouse.x, mouse.y); await step(); }
  };
  const middle = async (sel) => { const b = await page.locator(sel).first().boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };
  const click = async () => { press = 5; mark = "click"; await page.mouse.down(); await page.mouse.up(); };
  const say = (text) => page.evaluate((text) => { document.querySelector(".film-line")?.remove(); if (text) { const d = document.createElement("div"); d.className = "film-line"; d.textContent = text; document.body.append(d); } }, text);
  await run(300);
  await page.evaluate(() => window.overlayTest.emit("overlay-preparing", { requestId: "a", elapsedMs: 0 }));
  await run(1000);
  await page.evaluate(() => window.overlayTest.start(undefined, "a"));
  await run(2430);
  await page.evaluate(() => window.overlayTest.emit("subtitle-activity", { sessionId: window.overlayTest.sessionId, captureId: 1, state: "waiting" }));
  await run(1500);
  await say("終電は、まだ出ていない。");
  await run(300);
  await page.evaluate(() => { window.overlayTest.emit("subtitle-activity", { sessionId: window.overlayTest.sessionId, captureId: 2, state: "active" }); window.overlayTest.line(2, 640, "gpu", 1, "末班车还没开。"); });
  await run(1500);
  await go(...(await middle("#island-pair .language-target")));
  await click(); await run(1100);
  const options = page.locator('#island-pair .language-panel:popover-open [role="option"]');
  writeFileSync(`${out}/options.txt`, (await options.allTextContents()).join("|"));
  const english = await options.filter({ hasText: "英语" }).first().boundingBox();
  await go(english.x + 60, english.y + english.height / 2, 540);
  await run(240); await click(); await run(700);
  await page.evaluate(() => window.overlayTest.line(3, 640, "gpu", 1, "The last train hasn’t left yet."));
  await run(1700);
  await go(...(await middle("#exit-translation-button")));
  await run(150); await click(); await run(210);
  await say("");
  await page.evaluate(() => { window.overlayTest.pendingExit?.(); window.overlayTest.emit("overlay-visibility", false); });
  await run(3600);
  writeFileSync(`${out}/log.json`, JSON.stringify(log));
});
