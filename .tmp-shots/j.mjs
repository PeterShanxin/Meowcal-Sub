import path from "node:path";
import fs from "node:fs";
import { chromium } from "@playwright/test";
import sharp from "sharp";
import { home, WINDOW } from "./app-states.mjs";
import { openApp, startFrontend } from "./native-app.mjs";
const [, , tag, what = "all"] = process.argv;
const out = path.resolve("..", "out");
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ channel: "msedge" });
const frontend = await startFrontend();
const A = (family, mode) => ({ family, mode, origin: "switched", notice: "explored" });
const T = { sketch: A("sketch", "dark"), minimal: A("minimal", "dark"), classic: { theme: "midnight" }, sketchL: A("sketch", "light"), minimalL: A("minimal", "light"), classicL: { theme: "porcelain" } };
const SMALL = { width: 560, height: 430 };
const old = tag !== "new";
const report = {};
const fit = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); return e && [e.scrollHeight - e.clientHeight, e.scrollWidth - e.clientWidth]; }, sel);
async function setup(theme, locale, size = WINDOW, motion) {
  const zh = locale === "zh-CN";
  const calls = [];
  const app = await openApp(browser, frontend, locale, { version: "0.20.1", scale: 3, url: "wizard.html", size, settings: { appearance: T[theme], sourceLanguage: "ja-JP", targetLanguage: zh ? "zh-CN" : "en-US" }, answers: {
    usage_status: ({ prompt }) => ({ available: true, enabled: false, ask: prompt, installation_consent: false }), usage_notice_shown: () => true, usage_preview: () => null,
    usage_choose: (a) => (calls.push(a.enabled), null), close_engine_wizard: (a) => (calls.push(a), null) } });
  if (motion) await app.page.emulateMedia({ reducedMotion: "no-preference" });
  await app.page.waitForFunction(() => document.querySelector("meowcal-setup")?.loading === false);
  await app.page.evaluate((zh) => { const w = document.querySelector("meowcal-setup"); w.sampleSource = "明日、また会いましょう。"; w.sample = { translatedText: zh ? "明天再见吧。" : "See you again tomorrow.", latencyMs: 412 }; w.step = "ready"; }, zh);
  await app.page.locator(old ? ".usage-setup-notice, .usage-panel" : ".usage-consent").waitFor();
  await app.page.mouse.move(2, 250);
  await app.page.waitForTimeout(300);
  app.calls = calls;
  return app;
}
async function invite(theme, locale, size = WINDOW, lastAreas = false) {
  const c = { browser, frontend, locale, open: (o) => openApp(browser, frontend, locale, { version: "0.20.1", scale: 3, ...o }) };
  const calls = [];
  const app = await home(c, { size, settings: { appearance: T[theme] }, answers: {
    get_display_context: () => ({ multipleDisplays: false, region: null, lastAreas, captureBorder: false }),
    usage_status: ({ prompt }) => ({ available: true, enabled: false, ask: prompt, installation_consent: false }),
    usage_invitation_shown: () => (calls.push("shown"), true), usage_choose: ({ enabled }) => (calls.push(enabled), null) } });
  await app.page.locator(".invite-card").waitFor();
  await app.page.mouse.move(2, 250);
  await app.page.waitForTimeout(900);
  app.calls = calls;
  return app;
}
const save = (name, png) => fs.writeFileSync(path.join(out, name + ".png"), png);
const sheet = async (name, pngs, cols, w, h) => sharp({ create: { width: w * cols, height: h * Math.ceil(pngs.length / cols), channels: 3, background: "#000" } })
  .composite(await Promise.all(pngs.map(async (p, i) => ({ input: await sharp(p).resize({ width: w, height: h, fit: "contain", background: "#000" }).png().toBuffer(), left: (i % cols) * w, top: Math.floor(i / cols) * h })))).png({ palette: true, quality: 95, colours: 256 }).toFile(path.join(out, name + ".png"));
async function s(theme, locale, size) {
  const app = await setup(theme, locale, size);
  report[`setup-${theme}-${locale}-${(size ?? WINDOW).width}`] = await fit(app.page, ".wizard-content");
  const p = await app.picture();
  await app.close();
  return p;
}
const ALL = Object.keys(T);
if (old) {
  const list = tag.startsWith("v0.19") ? ["classic", "classicL"] : ["sketch", "minimal", "classic"];
  const p = [];
  for (const t of list) { const x = await s(t, "zh-CN"); save(`${tag}-${t}`, x); p.push(x); }
  await sheet(tag, p, p.length, 1020, 750);
} else if (what === "details") {
  const p = [];
  for (const [t, l, size] of [["sketch", "zh-CN"], ["minimal", "zh-CN"], ["classicL", "zh-CN"], ["sketchL", "en-US"], ["minimalL", "en-US"], ["classic", "en-US"], ["sketch", "zh-CN", SMALL], ["minimal", "zh-CN", SMALL], ["classic", "zh-CN", SMALL]]) {
    const app = await setup(t, l, size);
    await app.page.locator(".usage-consent .link-button").click();
    await app.page.locator(".usage-dialog[open]").waitFor();
    await app.page.waitForTimeout(500);
    report[`${t}-${l}-${(size ?? WINDOW).width}`] = await fit(app.page, ".usage-details");
    p.push(await app.picture());
    await app.close();
  }
  await sheet("DT", p, 3, 1360, 1044);
} else if (what === "flow") {
  const { screens } = await import("./screens/first-run.mjs");
  const locale = "zh-CN";
  const c = { browser, frontend, locale, open: (o) => openApp(browser, frontend, locale, { version: "0.20.1", scale: 3, ...o, settings: { appearance: T.sketch, ...o.settings } }) };
  const p = [];
  for (const id of ["welcome", "languages", "downloads", "model", "engine-measure", "ready"]) p.push(await screens[id](c));
  await sheet("FLOW", p, 2, 1360, 1000);
} else if (what === "gif") {
  const rows = [];
  for (const t of ["sketch", "minimal", "classicL"]) {
    const app = await setup(t, "zh-CN", WINDOW, true);
    const box = await app.page.locator(".usage-consent").boundingBox();
    const row = [];
    for (let i = 0; i < 60; i++) {
      await app.page.evaluate((ms) => { for (const a of document.getAnimations()) { a.pause(); a.currentTime = ms; } }, i * 160);
      row.push(await sharp(await app.page.screenshot({ clip: { x: 0, y: box.y - 10, width: 680, height: 510 - box.y } })).resize({ width: 900 }).png().toBuffer());
    }
    rows.push(row);
    await app.close();
  }
  const hs = await Promise.all(rows.map(async (r) => (await sharp(r[0]).metadata()).height));
  const H = hs.reduce((a, b) => a + b + 16, -16);
  const frames = [];
  for (let i = 0; i < 60; i++) {
    let top = 0;
    const parts = rows.map((r, k) => { const c = { input: r[i], left: 0, top }; top += hs[k] + 16; return c; });
    frames.push(await sharp({ create: { width: 900, height: H, channels: 3, background: "#f2f4f8" } }).composite(parts).png().toBuffer());
  }
  await sharp(frames, { join: { animated: true } }).gif({ delay: frames.map(() => 160), loop: 0, colours: 96, dither: 0 }).toFile(path.join(out, "faces.gif"));
  save("faces0", frames[0]);
  save("faces20", frames[20]);
} else {
  if (what !== "home") {
    let p = [];
    for (const t of ALL) { const x = await s(t, "zh-CN"); save(`setup-${t}`, x); p.push(x); }
    await sheet("SZ", p, 3, 1020, 750);
    p = [];
    for (const t of ["sketch", "minimal", "classicL"]) p.push(await s(t, "en-US"));
    for (const t of ["sketch", "minimal", "classic"]) p.push(await s(t, "zh-CN", SMALL));
    for (const t of ["sketch", "minimalL", "classic"]) p.push(await s(t, "en-US", SMALL));
    await sheet("SE", p, 3, 1020, 782);
  }
  if (what !== "setup") {
    let p = [];
    const q = [];
    for (const l of ["zh-CN", "en-US"]) for (const t of ALL) for (const last of [false, true]) {
      const app = await invite(t, l, WINDOW, last);
      const x = await app.picture();
      if (!last && l === "zh-CN") save(`home-${t}`, x);
      if (last) p.push(x);
      const b = app.page.locator(".invite-card .primary-button");
      const r = (report[`home-${t}-${l}-${last}`] = [app.calls.join(), await b.isEnabled(), ...(await fit(app.page, ".home-screen"))]);
      await b.click();
      await app.page.locator('.invite-corner[data-stage="thanks"]').waitFor();
      if (!last && l === "zh-CN") { await app.page.waitForTimeout(600); q.push(await app.picture()); }
      r.push(app.calls.join());
      await app.close();
    }
    await sheet("HA", p, 3, 1020, 750);
    await sheet("HT", q, 3, 1020, 750);
    p = [];
    for (const l of ["zh-CN", "en-US"]) for (const t of ["sketch", "minimal", "classic"]) { const app = await invite(t, l, SMALL, true); report[`homeS-${t}-${l}`] = [app.calls.join(), ...(await fit(app.page, ".home-screen"))]; p.push(await app.picture()); await app.close(); }
    await sheet("HS", p, 3, 840, 645);
  }
}
console.log(JSON.stringify(report));
await browser.close(); await frontend.close(); console.log("DONE");
