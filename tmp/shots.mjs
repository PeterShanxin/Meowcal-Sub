import { chromium } from "@playwright/test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { openApp, startFrontend } from "../scripts/user-flows/native-app.mjs";
const out = process.argv[2];
await mkdir(out, { recursive: true });
const frontend = await startFrontend();
const real = await chromium.launch({ channel: "msedge" });
const old = JSON.parse(await readFile(new URL("../src-tauri/tests/fixtures/settings/v0.19.0.json", import.meta.url), "utf8"));
const errors = [];
const queue = [];
for (const theme of ["midnight", "porcelain", "aurora", "cinema", "system", "none"]) for (const state of ["home", "running", "repair", "style", "settings-translation"]) queue.push([theme, state]);
async function worker() {
  for (let job = queue.shift(); job; job = queue.shift()) {
    const [theme, state] = job, name = `${theme}-${state}`;
    const browser = { newContext: async (options) => {
      const context = await real.newContext(options);
      await context.addInitScript(() => {
        Object.defineProperty(Date.prototype, "getHours", { value: () => 20, writable: false });
        Object.defineProperty(Math, "random", { value: () => 0.04, writable: false });
      });
      return context;
    } };
    const settings = structuredClone(old);
    settings.uiLanguage = "zh-CN";
    settings.translation.localEngine.model = "hy-mt";
    settings.translation.ocr = structuredClone(frontend.defaultSettings.translation.ocr);
    if (theme === "none") settings.appearance = undefined; else settings.appearance = { theme, reduceMotion: false };
    const status = () => state === "repair" ? { phase: "error", supportCode: "ENGINE_START_FAILED" } : { phase: "ready", serviceRunning: true };
    const app = await openApp(browser, frontend, "zh-CN", {
      version: "0.20.0", url: "index.html", size: { width: 680, height: 500 }, scale: 1, settings,
      storage: { "meowcal.setupAcknowledged": "true", "meowcal.featureTour.findSubtitles.v1": "1", "meowcal.featureTour.subtitleAreas.v1": "1" },
      answers: {
        usage_status: () => ({ available: true, enabled: true, ask: false, installation_consent: true }),
        get_engine_status: status, refresh_engine_status: status, make_engine_ready: status,
        get_display_context: () => ({ multipleDisplays: false, region: null, lastAreas: true, captureBorder: false }),
        get_capture_region: () => null, is_translation_running: () => state === "running",
      },
    });
    const { page } = app;
    const shot = (file) => page.screenshot({ path: `${out}/${file}.png`, animations: "disabled" });
    try {
      await page.locator(".home-action").waitFor(); await page.waitForTimeout(500);
      const notice = page.locator(".theme-notice");
      const has = (await notice.count()) > 0;
      if (state === "home" && has) {
        await shot(`${name}-notice`);
        await page.locator(".theme-notice-close").click();
        await page.waitForTimeout(200);
        const saved = await page.evaluate(() => localStorage.getItem("meowcal.appearance"));
        const after = await notice.count();
        // Open the app again on what it saved: the notice must not come back.
        const again = await openApp(browser, frontend, "zh-CN", { version: "0.20.0", url: "index.html", size: { width: 680, height: 500 }, scale: 1,
          settings: { ...settings, appearance: JSON.parse(saved) }, storage: { "meowcal.setupAcknowledged": "true", "meowcal.appearance": saved, "meowcal.featureTour.findSubtitles.v1": "1", "meowcal.featureTour.subtitleAreas.v1": "1" },
          answers: { usage_status: () => ({ available: true, enabled: true, ask: false, installation_consent: true }), get_engine_status: status, refresh_engine_status: status, make_engine_ready: status } });
        await again.page.locator(".home-action").waitFor(); await again.page.waitForTimeout(500);
        errors.push(`${name}: after close ${after}, after restart ${await again.page.locator(".theme-notice").count()}, saved ${saved}, theme ${await again.page.evaluate(() => document.documentElement.dataset.theme)}`);
        await again.close();
      }
      if (state === "style") await page.locator(".nav-button").nth(1).click();
      if (state === "settings-translation") { await page.locator(".nav-button").nth(2).click(); await page.locator(".settings-nav-item").nth(1).click(); }
      await page.waitForTimeout(500);
      await page.evaluate(() => document.activeElement?.blur());
      await shot(name);
    } catch (error) { errors.push(`${name}: ${error.message}`); }
    await app.close().catch(() => {});
  }
}
await Promise.all(Array.from({ length: 5 }, worker));
await writeFile(`${out}/errors.txt`, errors.join("\n"));
await real.close(); await frontend.close();
