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
import { chosen, home, selector } from "../user-flows/app-states.mjs";
import { openApp, repositoryRoot, startFrontend } from "../user-flows/native-app.mjs";
import { DESKTOP, DESKTOP_SCALE, film, REGION } from "../user-flows/scene.mjs";

const output = path.join(repositoryRoot, "site/assets/app");
const LOCALES = { en: "en-US", "zh-CN": "zh-CN" };

/** The box around the subtitle and the buttons under it, without the rest of the screen. */
const CONTROLS = { left: REGION.x - 30, top: 268, width: REGION.width + 60, height: 452 };
/**
 * On a phone the picture is as wide as a thumb: a short line on a small screen keeps
 * the buttons whole and their words readable. The picture is as high as `height`.
 */
const SMALL = {
  line: "間に合う。",
  screen: { width: 256, height: 480 },
  region: { x: 14, y: 208, width: 228, height: 60 },
  height: 232,
  scale: 2,
};
/** As high as the whole Subtitle style page. */
const WINDOW = { width: 680, height: 560 };

const cut = (picture, part, scale) =>
  sharp(picture).extract(
    Object.fromEntries(Object.entries(part).map(([side, size]) => [side, size * scale])),
  );

const screens = {
  async selection(c) {
    const app = await selector(c, { answers: { get_capture_region: () => REGION } });
    await app.page.locator("#action-buttons.visible").waitFor();
    return cut(await app.picture(), CONTROLS, DESKTOP_SCALE);
  },
  async "selection-phone"(c) {
    const { line, screen, region, height, scale } = SMALL;
    const part = {
      left: (DESKTOP.width - screen.width) / 2,
      top: DESKTOP.height - screen.height,
      ...screen,
    };
    const placed = { ...region, x: part.left + region.x, y: part.top + region.y };
    const scene = await film(c.browser, "", { lines: [{ text: line, region: placed }] });
    const snapshot = await cut(scene, part, DESKTOP_SCALE).png().toBuffer();
    const app = await c.open({
      url: "selector.html",
      size: screen,
      scale,
      settings: chosen(c),
      answers: {
        get_capture_region: () => region,
        get_selector_snapshot: () => ({
          imageUrl: `data:image/png;base64,${snapshot.toString("base64")}`,
          selectionId: 1,
          ...screen,
        }),
      },
    });
    await app.page.locator("#desktop-snapshot").evaluate((image) => image.decode());
    const buttons = app.page.locator("#action-buttons.visible");
    await buttons.waitFor();
    const { y, height: rows } = await buttons.boundingBox();
    const top = Math.round((region.y + y + rows - height) / 2);
    return cut(await app.picture(), { left: 0, top, width: screen.width, height }, scale);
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
