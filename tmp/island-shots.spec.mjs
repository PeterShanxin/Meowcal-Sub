import { expect } from "@playwright/test";
import { readFileSync, mkdirSync } from "node:fs";
import { moveCursor, openOverlay, test } from "../frontend-tests/browser/overlay-fixture.mjs";
const film = `data:image/webp;base64,${readFileSync(process.env.FILM).toString("base64")}`;
const out = process.env.OUT; mkdirSync(out, { recursive: true });
const after = process.env.AFTER === "1";
const themes = after ? { "sketch-light": { family: "sketch", mode: "light", theme: "midnight" }, "sketch-dark": { family: "sketch", mode: "dark", theme: "midnight" }, midnight: { family: "classic", mode: "system", theme: "midnight" }, porcelain: { family: "classic", mode: "system", theme: "porcelain" } } : { midnight: { theme: "midnight" }, porcelain: { theme: "porcelain" } };
test.use({ deviceScaleFactor: 2, viewport: { width: 1000, height: 620 } });
for (const [name, look] of Object.entries(themes)) {
  const open = async (page, { locale = "zh-CN", start = true, region = { x: 250, y: 400, width: 500, height: 70 } } = {}) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await openOverlay(page, region, locale, true, start);
    await page.addStyleTag({ content: `html{background:url("${film}") center/cover}` });
    await page.evaluate((a) => window.overlayTest.emit("ui-appearance-changed", { ...a, reduceMotion: false }), look);
  };
  const snap = async (page, what) => {
    await page.waitForTimeout(500);
    const size = page.viewportSize();
    await page.screenshot({ path: `${out}/${what}-${name}.png`, clip: { x: 0, y: 0, ...size } });
  };
  const pick = (page, side) => after ? page.locator(`#island-pair .language-${side}`).click() : page.locator("#island-pair").click();
  test(`states ${name}`, async ({ page }) => {
    await open(page, { start: false });
    await page.evaluate(() => window.overlayTest.emit("overlay-preparing", { requestId: "a", elapsedMs: 4000 }));
    await snap(page, "preparing");
    await page.evaluate(() => window.overlayTest.start(1, "a"));
    await snap(page, "started");
    await page.waitForTimeout(2600);
    await snap(page, "waiting");
    await page.evaluate(() => window.overlayTest.line(1, 640, "gpu", 1, "末班车还没开。"));
    await snap(page, "controls");
    const gear = await page.locator("#settings-button").boundingBox();
    await moveCursor(page, { x: gear.x + 16, y: gear.y + 16 });
    await page.mouse.move(gear.x + 16, gear.y + 16);
    await page.waitForTimeout(700);
    await snap(page, "hover-gear");
    if (after) { await page.locator("#island-pair .language-target").hover(); const b = await page.locator("#island-pair .language-target").boundingBox(); await moveCursor(page, { x: b.x + 20, y: b.y + 10 }); await page.waitForTimeout(700); await snap(page, "hover-language"); }
    await pick(page, "target");
    await snap(page, "menu");
    await page.keyboard.press("Escape");
  });
  test(`style ${name}`, async ({ page }) => {
    await open(page);
    await page.evaluate(() => window.overlayTest.line(1, 640, "gpu", 1, "末班车还没开。"));
    await page.locator("#settings-button").click();
    await snap(page, "style");
  });
  test(`finding ${name}`, async ({ page }) => {
    await open(page);
    await page.waitForTimeout(2600);
    await page.evaluate(() => window.overlayTest.publish((n) => { n.areas = []; n.autoFind = true; }));
    await snap(page, "finding");
    await pick(page, "source").catch(() => {});
    await snap(page, "finding-menu");
  });
  test(`exiting ${name}`, async ({ page }) => {
    await open(page);
    await page.evaluate(() => window.overlayTest.line(1, 640, "gpu", 1, "末班车还没开。"));
    await page.waitForTimeout(2600);
    await page.locator("#exit-translation-button").click();
    await snap(page, "exiting");
  });
  test(`long ${name}`, async ({ page }) => {
    await open(page, { locale: "en" });
    await page.evaluate(() => { window.overlayTest.emit("session-languages-changed", { sessionId: ++window.overlayTest.sessionId, sourceLanguage: "zh-TW", targetLanguage: "zh-CN", ocrEngine: "ppOcrV6" }); window.overlayTest.line(1, 640, "gpu", 1, "The last train is still here."); });
    await page.waitForTimeout(2600);
    await snap(page, "long");
    for (const id of [2, 3]) await page.evaluate((captureId) => window.overlayTest.emit("translation-update", { sessionId: window.overlayTest.sessionId, captureId, displayState: "engineSlow", timestamp: Date.now() }), id);
    await snap(page, "slow");
  });
  test(`narrow ${name}`, async ({ page }) => {
    await page.setViewportSize({ width: 380, height: 430 });
    await open(page, { locale: "en", region: { x: 20, y: 300, width: 340, height: 60 } });
    await page.evaluate(() => window.overlayTest.line(1, 640, "gpu", 1, "The last train."));
    await page.waitForTimeout(2600);
    await snap(page, "narrow");
    await pick(page, "target");
    await snap(page, "narrow-menu");
  });
}
