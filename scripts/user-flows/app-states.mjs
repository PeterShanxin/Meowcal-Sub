// Brings the real app to a state that several flows show: Home, the area selector,
// and the overlay on the film. The recipes in screens/ add what they are about.

import { DESKTOP, DESKTOP_SCALE, film, LINE, overFilm, REGION } from "./scene.mjs";

export const WINDOW = { width: 680, height: 500 };
const SETUP_DONE = { "meowcal.setupAcknowledged": "true" };
export const isChinese = (c) => c.locale === "zh-CN";
/** What this user picks: Japanese subtitles, translated into their own language. */
export const chosen = (c) => ({
  sourceLanguage: "ja-JP",
  targetLanguage: isChinese(c) ? "zh-CN" : "en-US",
});

// Home

export const home = (c, options = {}) =>
  c.open({
    url: "index.html",
    size: WINDOW,
    storage: SETUP_DONE,
    ...options,
    answers: {
      // Setup already asked. The app asks once, whatever the answer was.
      usage_status: () => ({ available: true, enabled: false, ask: false }),
      ...options.answers,
    },
    settings: {
      ...chosen(c),
      autoCheckUpdates: false,
      ...options.settings,
      translation: {
        ...c.frontend.defaultSettings.translation,
        localEngine: { model: "hy-mt", timeoutMs: 30000, cpuOnly: false },
        ...options.settings?.translation,
      },
    },
  });

export const homeScreen = (options) => async (c) => {
  const app = await home(c, options);
  await app.page.locator(".home-action").waitFor();
  return app.picture();
};

export const tourPage = (total, step, open) => async (c) => {
  const app = await home(c);
  await open(app);
  const dialog = app.page.locator("meowcal-feature-tour dialog[open]");
  await dialog.waitFor();
  for (let page = 1; page < step; page += 1)
    await dialog.getByRole("button", { name: app.say("Next"), exact: true }).click();
  await dialog.getByText(app.say("Step {step} of {total}", { step, total })).waitFor();
  return app.picture();
};

export async function pickSource(app, language) {
  await app.page.locator(".language-source").click();
  await app.page.getByRole("option", { name: language, exact: true }).click();
}

/** Home while `answers` hold the first start open. */
export async function starting(c, answers) {
  const app = await home(c, { answers });
  await app.page.locator(".home-action").click();
  return app;
}

// The selector and the overlay cover the whole screen, over the film.

export async function selector(c, { answers, box, scene = DESKTOP } = {}) {
  const snapshot = `data:image/png;base64,${(await film(c.browser)).toString("base64")}`;
  const app = await c.open({
    url: "selector.html",
    size: scene,
    scale: DESKTOP_SCALE,
    settings: chosen(c),
    answers: {
      get_selector_snapshot: () => ({ imageUrl: snapshot, selectionId: 1, ...DESKTOP }),
      ...answers,
    },
  });
  await app.page.locator('body[tabindex="-1"]').waitFor();
  await app.page.locator("#desktop-snapshot").evaluate((image) => image.decode());
  if (box) {
    const { mouse } = app.page;
    await mouse.move(box.x, box.y);
    await mouse.down();
    await mouse.move(box.x + box.width, box.y + box.height, { steps: 4 });
    await mouse.up();
  }
  return app;
}

export const SESSION = { sessionId: 1, requestId: "flow", ocrEngine: "ppOcrV6" };

export async function overlay(
  c,
  { areas = [{ ...REGION, origin: "drawn" }], autoFind = false, pins = [], settings, answers } = {},
) {
  const app = await c.open({
    url: "overlay.html",
    size: DESKTOP,
    scale: DESKTOP_SCALE,
    settings: { ...chosen(c), findSubtitles: autoFind, ...settings },
    answers: {
      get_capture_areas: () => ({
        revision: 1,
        autoFind,
        areas: areas.map((area, index) => ({ id: index + 1, plate: index + 1, ...area })),
        pins,
      }),
      ...answers,
    },
  });
  await app.listens("translation-interrupted");
  await app.emit("overlay-visibility", true);
  await app.emit("overlay-preparing", { requestId: "flow", elapsedMs: 0 });
  await app.page.locator('#translation-island[data-state="preparing"]').waitFor();
  return app;
}

export async function session(c, options) {
  const app = await overlay(c, options);
  await app.emit("overlay-session-started", { ...SESSION, ...chosen(c) });
  await app.page.locator('#translation-island[data-state="started"]').waitFor();
  return app;
}

export const islandShows = (app, state) =>
  app.page.locator(`#translation-island[data-state="${state}"]`).waitFor();

export async function translated(app, c, line = {}) {
  await app.emit("translation-update", {
    ...SESSION,
    captureId: 1,
    updateId: 1,
    areaId: 1,
    displayState: "translated",
    original: LINE.original,
    translated: LINE[chosen(c).targetLanguage],
    timestamp: 0,
    totalMs: 640,
    acceleration: "gpu",
    warnings: [],
    ...line,
  });
}

export const onFilm = async (c, app, subtitle, view) =>
  overFilm(c.browser, await app.picture({ omitBackground: true }), subtitle, view);
