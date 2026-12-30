import { chromium } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { openApp, startFrontend } from "../scripts/user-flows/native-app.mjs";
const out = process.argv[2]; await mkdir(out, { recursive: true });
const frontend = await startFrontend();
const real = await chromium.launch({ channel: "msedge" });
const log = [];
const old = JSON.parse(await readFile(new URL("../src-tauri/tests/fixtures/settings/v0.19.0.json", import.meta.url), "utf8"));
old.uiLanguage = "zh-CN"; old.translation.localEngine.model = "hy-mt"; old.targetLanguage = "zh-CN"; old.overlay = frontend.defaultSettings.overlay;
old.translation.ocr = structuredClone(frontend.defaultSettings.translation.ocr);
const done = { "meowcal.setupAcknowledged": "true", "meowcal.featureTour.findSubtitles.v1": "1", "meowcal.featureTour.subtitleAreas.v1": "1" };
const ready = () => ({ phase: "ready", serviceRunning: true });
let scheme = "dark";
const browser = { newContext: async (options) => {
  const context = await real.newContext({ ...options, colorScheme: scheme });
  await context.addInitScript(() => {
    Object.defineProperty(Date.prototype, "getHours", { value: () => 20, writable: false });
    Object.defineProperty(Math, "random", { value: () => 0.04, writable: false });
  });
  return context;
} };
async function open(settings, storage, extra = {}) {
  let saved = settings;
  const app = await openApp(browser, frontend, "zh-CN", { version: "0.20.0", url: extra.url ?? "index.html", size: { width: 680, height: 500 }, scale: 2, settings, storage,
    answers: { usage_status: () => ({ available: true, enabled: true, ask: false, installation_consent: true }), get_engine_status: ready, refresh_engine_status: ready, make_engine_ready: ready,
      get_display_context: () => ({ multipleDisplays: false, region: null, lastAreas: !extra.fresh, captureBorder: false }), get_capture_region: () => null,
      save_settings: (args) => { saved = args.settings ?? args.config ?? args; return saved; }, ...extra.answers } });
  return { app, page: app.page, saved: () => saved, shot: async (n) => { await app.page.waitForTimeout(550); await app.page.evaluate(() => document.activeElement?.blur()); await app.page.screenshot({ path: `${out}/${n}.png`, animations: "disabled" }); } };
}
async function step(name, run) { try { await run(); log.push(`${name}: ok`); } catch (e) { log.push(`${name}: ${e.message.slice(0, 500)}`); } }
for (const theme of ["midnight", "porcelain"]) await step(`general ${theme}`, async () => {
  const w = await open({ ...structuredClone(old), appearance: { theme, reduceMotion: false } }, done);
  await w.page.locator(".home-action").waitFor(); await w.shot(`old-1-home-${theme}`);
  await w.page.locator(".nav-button").nth(2).click(); await w.shot(`general-${theme}`); 
  await w.page.locator(".nav-button").nth(1).click(); await w.shot(`style-${theme}`); await w.app.close();
});
if (process.argv[4] !== "old") {
  await step("old user", async () => {
    const w = await open({ ...structuredClone(old), appearance: { theme: "aurora", reduceMotion: false } }, done);
    const { page } = w; await page.locator(".home-action").waitFor();
    await w.shot("walk-old-1"); log.push(JSON.stringify(w.saved().appearance));
    await page.getByRole("button", { name: "探索主题" }).click(); await w.shot("walk-old-2"); log.push(JSON.stringify(w.saved().appearance));
    await page.locator(".family-card").nth(0).click(); await w.shot("walk-old-3"); log.push(JSON.stringify(w.saved().appearance));
    await page.locator(".nav-button").nth(0).click(); await w.shot("walk-old-4");
    await page.locator(".nav-button").nth(2).click(); await page.locator(".family-card").nth(2).click(); await w.shot("walk-old-5"); log.push(JSON.stringify(w.saved().appearance));
    await page.locator(".nav-button").nth(0).click(); await w.shot("walk-old-6");
    log.push(`notice again: ${await page.locator(".theme-notice").count()}`);
    const kept = w.saved(); await w.app.close();
    const again = await open(kept, { ...done, "meowcal.appearance": JSON.stringify(kept.appearance) });
    await again.page.locator(".home-action").waitFor(); await again.shot("walk-old-7");
    log.push(`after restart: ${await again.page.locator(".theme-notice").count()} ${await again.page.evaluate(() => document.documentElement.dataset.theme)}`); await again.app.close();
  });
  for (const mode of ["light", "dark"]) await step(`new user ${mode}`, async () => {
    scheme = mode;
    const setup = await open(undefined, {}, { url: "wizard.html", fresh: true, answers: { get_engine_status: () => ({ phase: "notInstalled", serviceRunning: false }), refresh_engine_status: () => ({ phase: "notInstalled", serviceRunning: false }) } }).catch((e) => { log.push(e.message); });
    if (setup) { await setup.page.locator("h1").first().waitFor(); await setup.shot(`walk-new-1-${mode}`);
      log.push(`setup ${await setup.page.evaluate(() => document.documentElement.dataset.theme)} ${await setup.page.evaluate(() => localStorage.getItem("meowcal.appearance"))}`);
      const cache = await setup.page.evaluate(() => localStorage.getItem("meowcal.appearance")); await setup.app.close();
      // Setup leaves an engine in the settings and no appearance.
      const fresh = structuredClone(old); delete fresh.appearance; fresh.findSubtitles = false; fresh.sourceLanguage = "ja-JP"; fresh.appearance = undefined;
      const w = await open(fresh, { ...done, "meowcal.featureTour.findSubtitles.v1": undefined, "meowcal.appearance": cache }, { fresh: true });
      await w.page.locator(".home-action").waitFor(); await w.shot(`walk-new-2-${mode}`);
      log.push(`home ${await w.page.evaluate(() => document.documentElement.dataset.theme)} notice ${await w.page.locator(".theme-notice").count()}`);
      await w.page.locator(".nav-button").nth(2).click(); await w.shot(`walk-new-3-${mode}`);
      await w.page.locator(".family-card").nth(1).click(); await w.shot(`walk-new-4-${mode}`); log.push(JSON.stringify(w.saved().appearance));
      await w.page.locator(".nav-button").nth(0).click(); await w.shot(`walk-new-5-${mode}`); await w.app.close(); }
  });
}
await writeFile(`${out}/errors.txt`, log.join("\n"));
await real.close(); await frontend.close();
