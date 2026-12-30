import { chromium } from "@playwright/test";
import { mkdir, writeFile } from "node:fs/promises";
import { openApp, startFrontend, PENDING } from "../scripts/user-flows/native-app.mjs";
const out = process.argv[2], only = process.argv[3] && new RegExp(process.argv[3]);
await mkdir(out, { recursive: true });
const frontend = await startFrontend();
const real = await chromium.launch({ channel: "msedge" });
const LINES = 11;
const N = { width: 680, height: 500 }, C = { width: 546, height: 422 }, L = { width: 1600, height: 900 };
const engineOk = { model: "hy-mt", timeoutMs: 30000, cpuOnly: false };
const ready = { find: true, last: true, pair: ["ja-JP", "zh-CN"], hour: 20, line: 0 };
const shots = {};
const M = { family: "minimal" };
const add = (name, o) => { for (const mode of o.modes ?? ["light", "dark"]) shots[`${name}-${mode}`] = { ...ready, size: N, ...o, mode }; };
add("sleep", { hour: 2, line: 0 });
add("cup", { hour: 8, line: 1 });
add("noodles", { hour: 12, line: 0 });
add("sofa", { hour: 20, line: 0 });
add("projector", { hour: 20, line: 1 });
add("popcorn", { line: 2 });
add("headphones", { line: 3 });
add("birds", { line: 5 });
add("compact-cup", { hour: 8, line: 1, size: C });
add("compact-sleep", { hour: 2, line: 0, size: C });
add("compact-popcorn", { line: 2, size: C });
add("first", { find: false, last: false, hour: 20, line: 0 });
add("compact-first", { find: false, last: false, hour: 20, line: 0, size: C });
add("setup", { engine: { phase: "notInstalled" }, model: null });
add("loading", { loading: true });
add("starting", { act: "start" });
add("running", { running: true });
add("compact-running", { running: true, size: C });
add("repair", { engine: { phase: "error", supportCode: "ENGINE_START_FAILED" } });
add("compact-repair", { engine: { phase: "error", supportCode: "ENGINE_START_FAILED" }, size: C });
add("long", { locale: "en-US", pair: ["zh-Hans", "zh-Hant"], hour: 20, line: 7 });
add("longer", { locale: "en-US", pair: ["ja-JP", "zh-Hant"], hour: 20, line: 7, modes: ["light"] });
add("compact-long", { locale: "en-US", pair: ["zh-Hans", "zh-Hant"], hour: 20, line: 7, size: C });
add("menu", { act: "menu" });
add("language", { act: "language", modes: ["light"] });
add("large", { hour: 20, line: 1, size: L, scale: 1 });
add("usage", { usage: true, modes: ["light"] });
add("compact-usage", { usage: true, size: C, modes: ["light"] });
add("style-page", { screen: 1 });
add("compact-style", { screen: 1, size: C });
add("tall-style", { screen: 1, size: { width: 680, height: 660 } });
add("large-style", { screen: 1, size: L, scale: 1 });
add("en-style", { screen: 1, locale: "en-US" });
add("tiny-style", { screen: 1, size: { width: 340, height: 700 } });
add("tiny-minimal-style", { ...M, screen: 1, size: { width: 340, height: 700 } });
add("settings-page", { screen: 2 });
add("anim-cup", { hour: 8, line: 1, anim: true, modes: ["light"] });
add("anim-projector", { line: 1, anim: true, modes: ["dark"] });
add("anim-popcorn", { line: 2, anim: true, modes: ["dark"] });
add("anim-loading", { loading: true, anim: true, modes: ["light"] });
shots["before-dark"] = { ...ready, size: N, classic: "midnight" };
shots["before-light"] = { ...ready, size: N, classic: "porcelain" };

for (const [n, o] of Object.entries({ "minimal": {}, "minimal-first": { find: false, last: false }, "minimal-running": { running: true }, "minimal-repair": { engine: { phase: "error", supportCode: "ENGINE_START_FAILED" } }, "minimal-setup": { engine: { phase: "notInstalled" }, model: null }, "minimal-loading": { loading: true }, "minimal-long": { locale: "en-US", pair: ["zh-Hans", "zh-Hant"] }, "minimal-usage": { usage: true } })) {
  add(n, { ...o, ...M }); add(`compact-${n}`, { ...o, ...M, size: C });
}
add("minimal-ar", { ...M, pair: ["en", "ar"], modes: ["light"] });
add("minimal-en", { ...M, locale: "en-US", pair: ["ja-JP", "en-US"], modes: ["dark"] });
add("minimal-large", { ...M, size: L, scale: 1 });
add("minimal-mid", { ...M, size: { width: 1000, height: 700 }, modes: ["light"] });
add("minimal-style", { ...M, screen: 1 });
add("compact-minimal-style", { ...M, screen: 1, size: C });
add("tall-minimal-style", { ...M, screen: 1, size: { width: 680, height: 660 } });
add("large-minimal-style", { ...M, screen: 1, size: L, scale: 1 });
add("en-minimal-style", { ...M, screen: 1, locale: "en-US" });
for (const c of ["midnight", "porcelain"]) for (const [n, size] of [["", N], ["tall-", { width: 680, height: 660 }]]) shots[`${n}classic-style-${c}`] = { ...ready, size, classic: c, screen: 1 };
add("minimal-settings", { ...M, screen: 2 });
add("compact-settings", { screen: 2, size: C });
add("large-settings", { screen: 2, size: L, scale: 1 });
add("en-settings", { screen: 2, locale: "en-US" });
add("translation", { screen: 2, section: 1 });
add("engine", { screen: 2, section: 3, modes: ["dark"] });
for (const [n, c] of [["midnight", "midnight"], ["porcelain", "porcelain"], ["aurora", "aurora"], ["cinema", "cinema"]]) {
  shots[`notice-${n}`] = { ...ready, size: N, classic: c, notice: true };
  shots[`classic-settings-${n}`] = { ...ready, size: N, classic: c, screen: 2 };
}
shots["compact-notice"] = { ...ready, size: C, classic: "midnight", notice: true };
shots["en-notice"] = { ...ready, size: N, classic: "porcelain", notice: true, locale: "en-US" };
for (const i of [2, 4, 5, 6, 7]) add(`section${i}`, { screen: 2, section: i });
add("engines", { screen: 2, section: 3 });
add("tour", { screen: 2, section: 1, act2: "text=看看怎么用" });
add("languages", { act: "language" });
add("compact-languages", { act: "language", size: C });
add("feedback", { act2: "[aria-label='反馈'], .feedback-open, .title-actions button, header button" });
add("selector", { url: "selector.html", size: { width: 1000, height: 600 } });
add("minimal-languages", { ...M, act: "language" });
add("wizard", { url: "wizard.html", size: { width: 760, height: 620 } });
add("wizard-minimal", { url: "wizard.html", size: { width: 760, height: 620 }, ...M });
add("wizard-ready", { url: "wizard.html", size: { width: 760, height: 620 }, modes: [] });
const errors = [];
const queue = Object.entries(shots).filter(([name]) => !only || only.test(name));
async function worker() {
  for (let job = queue.shift(); job; job = queue.shift()) {
  const [name, o] = job;
  const browser = { newContext: async (options) => {
    const context = await real.newContext(options);
    await context.addInitScript(({ hour, random }) => {
      Object.defineProperty(Date.prototype, "getHours", { value: () => hour, writable: false });
      Object.defineProperty(Math, "random", { value: () => random, writable: false });
    }, { hour: o.hour, random: (o.line + 0.5) / LINES });
    return context;
  } };
  const status = () => o.engine ?? { phase: "ready", serviceRunning: true };
  const app = await openApp(browser, frontend, o.locale ?? "zh-CN", {
    version: "0.19.0", url: o.url ?? "index.html", size: o.size, scale: o.scale ?? 2,
    storage: { ...(o.loading && { "meowcal.appearance": JSON.stringify({ family: o.family ?? "sketch", mode: o.mode, theme: "midnight", reduceMotion: false }) }), "meowcal.setupAcknowledged": "true", "meowcal.featureTour.findSubtitles.v1": "1", "meowcal.featureTour.subtitleAreas.v1": "1" },
    settings: {
      sourceLanguage: o.pair[0], targetLanguage: o.pair[1], findSubtitles: o.find, autoCheckUpdates: false,
      appearance: o.classic ? { theme: o.classic, reduceMotion: false, ...(!o.notice && { family: "classic", origin: "kept", notice: "shown" }) } : { family: o.family ?? "sketch", mode: o.mode, theme: "midnight", reduceMotion: false },
      translation: { ...frontend.defaultSettings.translation, localEngine: o.model === null ? { ...engineOk, model: null } : engineOk },
    },
    answers: {
      ...(o.loading && { get_settings: () => PENDING }),
      usage_status: () => ({ available: true, enabled: true, ask: o.usage === true, installation_consent: true }),
      get_engine_status: status, refresh_engine_status: status, make_engine_ready: status,
      get_display_context: () => ({ multipleDisplays: false, region: null, lastAreas: o.last, captureBorder: false }),
      get_capture_region: () => null,
      is_translation_running: () => o.running === true,
      prepare_translation: () => (o.act === "start" ? PENDING : null),
    },
  });
  try {
    if (o.url) { await app.page.waitForTimeout(900); await app.page.screenshot({ path: `${out}/${name}.png`, animations: "disabled" }); await app.close(); continue; }
    await app.page.locator(".home-action").waitFor();
    await app.page.waitForTimeout(350);
    if (o.act === "start") await app.page.locator(".home-action").click();
    if (o.act === "menu") await app.page.locator(".home-finding button").click();
    if (o.act === "language") await app.page.locator(".language-target").click();
    if (o.screen) await app.page.locator(".nav-button").nth(o.screen).click();
    if (o.section) await app.page.locator(".settings-nav-item").nth(o.section).click();
    await app.page.waitForTimeout(400);
    await app.page.evaluate(() => document.activeElement?.matches("h1") && document.activeElement.blur());
    if (o.act2) { await app.page.locator(o.act2).first().click(); await app.page.waitForTimeout(600); }
    if (o.anim) {
      await app.page.emulateMedia({ reducedMotion: "no-preference" });
      await app.page.evaluate(() => { document.documentElement.dataset.reduceMotion = "false"; });
      const box = await app.page.locator("meowcal-art").boundingBox();
      const clip = { x: box.x - 10, y: box.y - 10, width: box.width + 20, height: box.height + 20 };
      for (let i = 0; i < 80; i++) {
        await app.page.evaluate((t) => document.getAnimations().forEach((a) => { a.pause(); a.currentTime = t; }), i * 100);
        await app.page.screenshot({ path: `${out}/${name}-${String(i).padStart(2, "0")}.png`, clip });
      }
    } else await app.page.screenshot({ path: `${out}/${name}.png`, animations: "disabled" });
  } catch (error) { errors.push(`${name}: ${error.message}`); await app.page.screenshot({ path: `${out}/${name}-failed.png` }).catch(() => {}); }
  await app.close().catch((error) => errors.push(`${name}: ${error.message}`));
  }
}
await Promise.all(Array.from({ length: 5 }, worker));
await writeFile(`${out}/errors.txt`, errors.join("\n"));
console.log(errors.join("\n") || "no errors");
await real.close(); await frontend.close();
