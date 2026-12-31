// Takes the pictures of the app that the product site shows, in both languages and
// in the light and the dark of the app's default theme.
//
//   node scripts/site/capture-app.mjs
//
// The frontend is the real one; the native side answers as in scripts/user-flows/.
// Take them again in the release pull request when a release changes these screens.

import { mkdir } from "node:fs/promises";
import path from "node:path";
import { chromium } from "@playwright/test";
import sharp from "sharp";
import { home, selector } from "../user-flows/app-states.mjs";
import { openApp, repositoryRoot, startFrontend } from "../user-flows/native-app.mjs";
import { DESKTOP_SCALE, REGION } from "../user-flows/scene.mjs";

const output = path.join(repositoryRoot, "site/assets/app");
const LOCALES = { en: "en-US", "zh-CN": "zh-CN" };

/** The box around the subtitle and the buttons under it, without the rest of the screen. */
const CONTROLS = { left: REGION.x - 30, top: 268, width: REGION.width + 60, height: 452 };
/** As high as the whole Subtitle style page. */
const WINDOW = { width: 680, height: 560 };

const screens = {
  async selection(c) {
    const app = await selector(c, { answers: { get_capture_region: () => REGION } });
    await app.page.locator("#action-buttons.visible").waitFor();
    const scaled = Object.entries(CONTROLS).map(([side, size]) => [side, size * DESKTOP_SCALE]);
    return sharp(await app.picture()).extract(Object.fromEntries(scaled));
  },
  async style(c) {
    const app = await home(c, { size: WINDOW });
    await app.press("Subtitle style");
    await app.page.locator("main .slider").first().waitFor();
    return sharp(await app.picture());
  },
};

await mkdir(output, { recursive: true });
const frontend = await startFrontend();
const browser = await chromium.launch({
  channel: process.env.MEOWCAL_BROWSER_CHANNEL || "msedge",
});
try {
  for (const [language, locale] of Object.entries(LOCALES)) {
    for (const scheme of ["light", "dark"]) {
      const open = async (options) => {
        const app = await openApp(browser, frontend, locale, options);
        await app.page.emulateMedia({ colorScheme: scheme });
        return app;
      };
      for (const [name, take] of Object.entries(screens)) {
        const picture = await take({ browser, frontend, locale, open });
        await picture
          .webp({ quality: 92 })
          .toFile(path.join(output, `${name}.${language}.${scheme}.webp`));
      }
    }
  }
} finally {
  await browser.close();
  await frontend.close();
}
