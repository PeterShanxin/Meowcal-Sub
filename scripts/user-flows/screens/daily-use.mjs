// How to reach each screen of docs/user-flows/daily-use.json in the real app.
// The person has finished setup, has seen both tours, and used the app before.

import {
  chosen,
  home,
  isChinese,
  islandShows,
  onFilm,
  overlay,
  selector,
  session,
  SESSION,
  translated,
} from "../app-states.mjs";
import { defaultShortcuts, fail, PENDING, shortcutStatus } from "../native-app.mjs";
import { DESKTOP, film, LINE, overFilm, REGION } from "../scene.mjs";

export { sketches } from "../sketches/daily-use.mjs";

const DISPLAY_CHANGED = "The display changed. Select the subtitle area again.";

// More text than the one subtitle of the film

/** A second subtitle, at the top of the picture. */
const UPPER = {
  region: { x: 300, y: 44, width: 680, height: 60 },
  text: "次は、終点みなとまち。",
  "zh-CN": "下一站，终点站港町。",
  "en-US": "Next stop: Minatomachi, the last stop.",
};
const SIGNS = [
  [{ x: 90, y: 180 }, "本日の最終便", "今日末班", "Last one today"],
  [{ x: 960, y: 180 }, "待合室", "候车室", "Waiting room"],
  [{ x: 90, y: 340 }, "きっぷ売り場", "售票处", "Tickets"],
  [{ x: 960, y: 340 }, "海側出口", "海边出口", "Sea exit"],
].map(([at, text, chinese, english]) => ({
  region: { ...at, width: 230, height: 44 },
  text,
  "zh-CN": chinese,
  "en-US": english,
}));
const TWO_LINES = { lines: [UPPER] };

/** The next film plays in a window, so its subtitle is not where the area is. */
const SMALL_VIDEO = { video: { x: 60, y: 40, width: 896, height: 504 } };
const NEW_PLACE = { x: 168, y: 402 };
const ALMOST_ALL = { x: 40, y: 40, width: 1200, height: 640 };

// Home

const USED_BEFORE = {
  "meowcal.setupAcknowledged": "true",
  "meowcal.translatedOnce.v1": "1",
  "meowcal.featureTour.subtitleAreas.v1": "1",
  "meowcal.featureTour.findSubtitles.v1": "1",
  "meowcal.recentLanguages.source": '["ja","ko","en"]',
};
const displayContext = (change) => () => ({
  multipleDisplays: false,
  region: REGION,
  lastAreas: true,
  captureBorder: false,
  ...change,
});

async function dailyHome(c, { answers, ...options } = {}) {
  const app = await home(c, {
    storage: USED_BEFORE,
    ...options,
    answers: {
      get_capture_region: () => REGION,
      get_display_context: displayContext(),
      ...answers,
    },
  });
  await app.page.locator(".home-action:enabled").waitFor();
  return app;
}
const homeShows = (options) => async (c) => (await dailyHome(c, options)).picture();

const RUNNING = {
  is_translation_running: () => true,
  get_active_reader: () => null,
  feedback_preview: () => PENDING,
};

const SHORTCUT_TAKEN = {
  get_translation_shortcuts: () =>
    shortcutStatus(defaultShortcuts, { savedError: "SAVED_SHORTCUT_IN_USE" }),
  set_translation_shortcuts: ({ config }) => shortcutStatus(config),
};
async function shortcutSettings(c, answers) {
  const app = await dailyHome(c, { answers });
  await app.press("Settings");
  await app.press("Shortcuts");
  await app.page.locator(".shortcut-input").first().waitFor();
  return app;
}

// The selector

/** The selector opens with the box that was confirmed last time. */
async function lastBox(c, answers) {
  const app = await selector(c, { answers: { get_capture_region: () => REGION, ...answers } });
  await app.page.locator("#action-buttons.visible").waitFor();
  return app;
}
const drawnBox = (box, answers) => async (c) => (await selector(c, { box, answers })).picture();

// The overlay

/** The native side's subtitle areas. An edit answers with the new snapshot. */
function keepAreas(areas, { autoFind = false, pins = [] }) {
  let snapshot = {
    revision: 1,
    autoFind,
    areas: areas.map((area, index) => ({
      id: index + 1,
      plate: index + 1,
      origin: "drawn",
      ...area,
    })),
    pins,
  };
  const without = (plate) => snapshot.pins.filter((pin) => pin.plate !== plate);
  const changes = {
    remove: ({ id }) => ({ areas: snapshot.areas.filter((area) => area.id !== id) }),
    adjust: ({ id, region }) => ({
      areas: snapshot.areas.map((area) =>
        area.id === id ? { ...area, ...region, origin: "drawn" } : area,
      ),
    }),
    merge: ({ from, into }) => ({
      areas: snapshot.areas.map((area) => (area.plate === from ? { ...area, plate: into } : area)),
      pins: without(from),
    }),
    pin: ({ plate, x, y }) => ({ pins: [...without(plate), { plate, x, y }] }),
    unpin: ({ plate }) => ({ pins: without(plate) }),
  };
  return {
    get_capture_areas: () => snapshot,
    edit_capture_areas: ({ edit }) =>
      (snapshot = {
        ...snapshot,
        revision: snapshot.revision + 1,
        ...changes[edit.kind](edit),
      }),
  };
}

/** A running session. `lines` are the texts of the areas, in the same order. */
async function watching(c, { areas = [REGION], lines = [LINE], answers, ...options } = {}) {
  const app = await session(c, {
    ...options,
    answers: { ...keepAreas(areas, options), ...answers },
  });
  for (const [index, line] of lines.entries()) await says(app, c, index + 1, line);
  if (areas.length && lines.length) await islandShows(app, "controls");
  return app;
}

const says = (app, c, number, line) =>
  translated(app, c, {
    areaId: number,
    captureId: number,
    updateId: number,
    original: line.text ?? line.original,
    translated: line[chosen(c).targetLanguage],
  });

/** Nothing was read for a while: the line goes, and the island says that it waits. */
async function goesQuiet(app) {
  await app.emit("translation-update", {
    ...SESSION,
    areaId: 1,
    captureId: 20,
    updateId: 20,
    displayState: "noSubtitleText",
    original: "",
    translated: "",
    timestamp: 0,
    totalMs: 0,
    warnings: [],
  });
  await app.emit("subtitle-activity", { sessionId: 1, captureId: 21, state: "waiting" });
  await islandShows(app, "waiting");
}

const fades = (app) => app.page.locator("#capture-frames.faded").waitFor();

async function keyboardIsland(c) {
  const app = await watching(c);
  await fades(app);
  await app.emit("translation-shortcut-invoked", "focus");
  await app.page.locator("#island-pair .language-source:focus").waitFor();
  return app;
}

/** Moves the pointer. The overlay asks Windows for its place, too. */
async function pointAt(app, { x, y }, options) {
  await app.page.evaluate(
    (point) => {
      globalThis.__TAURI__.window.cursorPosition = async () => point;
    },
    { x, y },
  );
  await app.page.mouse.move(x, y, options);
}

async function pointTo(app, target) {
  const place = await app.page.locator(target).boundingBox();
  const middle = { x: place.x + place.width / 2, y: place.y + place.height / 2 };
  await pointAt(app, middle);
  return middle;
}

async function click(app, target) {
  const { x, y } = await pointTo(app, target);
  await app.page.mouse.click(x, y);
}

/** Holds the mouse button from one place to another. */
async function drag(app, from, to) {
  await pointAt(app, from);
  await app.page.mouse.down();
  await pointAt(app, to, { steps: 6 });
}

async function dragPlate(app, plate, to) {
  await drag(app, await pointTo(app, `[data-plate="${plate}"] .plate-card`), to);
}

const ABOVE = { x: 640, y: 150 };
async function movedPlate(c) {
  const app = await watching(c);
  await dragPlate(app, 1, ABOVE);
  await app.page.mouse.up();
  await app.page.locator(".plate-reset").waitFor();
  return app;
}

const twoAreas = (c, options) =>
  watching(c, { areas: [REGION, UPPER.region], lines: [LINE, UPPER], ...options });
const FOUND = { origin: "found" };

async function joining(c) {
  const app = await twoAreas(c);
  const onto = await pointTo(app, '[data-plate="2"] .plate-card');
  await dragPlate(app, 1, onto);
  await app.page.locator(".plate-hint:not([hidden])").waitFor();
  return app;
}

async function drawing(c, to) {
  const app = await watching(c);
  await click(app, "#island-add-area");
  await app.page.locator("#area-draw:not([hidden])").waitFor();
  await drag(app, UPPER.region, to);
  return app;
}

const overNextFilm = (c, app) => onFilm(c, app, LINE.original, SMALL_VIDEO);
/** The old area over the next film, with the pointer on the area's outline. */
async function misplaced(c) {
  const app = await watching(c);
  await goesQuiet(app);
  await pointAt(app, { x: REGION.x + 200, y: REGION.y + 3 });
  await app.page.locator(".capture-frame[data-near]").waitFor();
  return app;
}
/** A minute later the app has found the subtitles of the next film. */
async function placeFound(c) {
  const app = await watching(c);
  await goesQuiet(app);
  await fades(app);
  const region = { ...REGION, ...NEW_PLACE };
  await app.emit("capture-area-suggestion", { kind: "movedArea", id: 1, region, read: true });
  await islandShows(app, "suggestion");
  return app;
}
const shifted = (share) => ({
  x: REGION.x + 200 + (NEW_PLACE.x - REGION.x) * share,
  y: REGION.y + 3 + (NEW_PLACE.y - REGION.y) * share,
});

async function openPicker(c, options) {
  const app = await watching(c, options);
  await click(app, "#island-pair .language-source");
  await app.page.getByRole("listbox").waitFor();
  return app;
}
async function pickOnIsland(app, side, language) {
  const trigger = app.page.locator(`#island-pair .language-${side}`);
  if ((await trigger.getAttribute("aria-expanded")) !== "true") await trigger.click();
  await app.page.getByRole("option", { name: language, exact: true }).click();
}

export const screens = {
  // Open the app
  home: homeShows(),
  languages: async (c) => {
    const app = await dailyHome(c);
    await app.page.locator(".language-source").click();
    await app.page.getByRole("option").first().waitFor();
    await app.page.mouse.move(0, 0);
    return app.picture();
  },
  "swap-blocked": (c) => homeShows({ settings: { targetLanguage: "ar" } })(c),
  "home-swapped": async (c) => {
    const app = await dailyHome(c);
    await app.page.locator(".language-swap").click();
    const source = isChinese(c) ? "中文" : "English";
    await app.page.locator(".language-source .language-name", { hasText: source }).waitFor();
    return app.picture();
  },
  "home-find": homeShows({ settings: { findSubtitles: true } }),
  "other-screen": homeShows({
    answers: {
      get_capture_region: () => null,
      get_display_context: displayContext({
        multipleDisplays: true,
        region: null,
        lastAreas: false,
      }),
    },
  }),
  "no-shortcuts": homeShows({ answers: SHORTCUT_TAKEN }),
  "shortcut-taken": async (c) => (await shortcutSettings(c, SHORTCUT_TAKEN)).picture(),
  "shortcut-set": async (c) => {
    const app = await shortcutSettings(c, SHORTCUT_TAKEN);
    const field = app.page.locator(".shortcut-input").last();
    await field.click();
    await field.press("Control+Alt+Y");
    await app.page.getByRole("alert").waitFor({ state: "hidden" });
    return app.picture();
  },
  "shortcuts-off": async (c) => {
    const app = await shortcutSettings(c, SHORTCUT_TAKEN);
    await app.page.locator("input.switch").click();
    await app.page.getByRole("alert").waitFor({ state: "hidden" });
    return app.picture();
  },

  // Draw the area
  "box-last": async (c) => (await lastBox(c)).picture(),
  "box-draw": async (c) => {
    const app = await lastBox(c);
    await app.press("selector.redraw");
    return app.picture();
  },
  "box-ready": drawnBox(REGION),
  "box-screens": async (c) =>
    (
      await lastBox(c, { get_display_context: displayContext({ multipleDisplays: true }) })
    ).picture(),
  "box-enter": async (c) => {
    const app = await selector(c);
    await app.page.keyboard.press("Enter");
    await app.page.locator("#confirm-btn:focus").waitFor();
    return app.picture();
  },
  "box-small": drawnBox({ x: 420, y: 540, width: 34, height: 12 }),
  "box-edge": async (c) => {
    const lowest = { x: 300, y: 650, width: 680, height: 58 };
    const picture = await film(c.browser, "", { lines: [{ text: LINE.original, region: lowest }] });
    const imageUrl = `data:image/png;base64,${picture.toString("base64")}`;
    return drawnBox(lowest, {
      get_selector_snapshot: () => ({ imageUrl, selectionId: 1, ...DESKTOP }),
    })(c);
  },
  "box-large": drawnBox(ALMOST_ALL),
  "box-no-room": (c) =>
    drawnBox(ALMOST_ALL, {
      get_settings: () => ({
        uiLanguage: "system",
        overlay: { ...c.frontend.defaultSettings.overlay, showInScreenCapture: true },
      }),
    })(c),
  "box-display-changed": async (c) => {
    const app = await lastBox(c, { complete_area_selection: fail(DISPLAY_CHANGED) });
    await app.press("selector.start");
    await app.sees("selector.displayChanged");
    return app.picture();
  },

  // Watch
  loading: async (c) => {
    const app = await overlay(c);
    await app.emit("overlay-preparing", { requestId: "flow", elapsedMs: 5100 });
    return onFilm(c, app);
  },
  "last-areas": async (c) => {
    const app = await twoAreas(c, { pins: [{ plate: 1, x: 300, y: 430 }] });
    return onFilm(c, app, LINE.original, TWO_LINES);
  },
  "home-starting": async (c) => {
    const app = await dailyHome(c, {
      answers: {
        refresh_engine_status: () => ({ phase: "notRunning" }),
        make_engine_ready: () => PENDING,
      },
    });
    await app.page.locator(".home-last-action").click();
    await app.sees("Starting…");
    return app.picture();
  },
  finding: async (c) => {
    const app = await watching(c, { areas: [], lines: [], autoFind: true });
    await islandShows(app, "finding");
    return onFilm(c, app, "");
  },
  found: async (c) => {
    const app = await watching(c, { areas: [{ ...REGION, ...FOUND }], autoFind: true });
    return onFilm(c, app);
  },
  "finding-slow": async (c) => {
    const app = await watching(c, { areas: [], lines: [], autoFind: true });
    await islandShows(app, "finding");
    await app.page.evaluate(() => {
      const now = globalThis.performance.now.bind(globalThis.performance);
      globalThis.performance.now = () => now() + 31_000;
      globalThis.dispatchEvent(new Event("resize"));
    });
    await app.page.locator(".island-orbit").waitFor({ state: "hidden" });
    return onFilm(c, app, "");
  },
  started: async (c) => onFilm(c, await session(c), ""),
  reading: async (c) => onFilm(c, await watching(c)),
  "island-languages": async (c) => onFilm(c, await openPicker(c)),
  "language-changed": async (c) => {
    const other = isChinese(c) ? ["英语", "en-US"] : ["Chinese (Simplified)", "zh-CN"];
    const app = await openPicker(c, {
      answers: {
        change_translation_languages: ({ sessionId, ...pair }) => ({
          ...SESSION,
          ...pair,
          sessionId: sessionId + 1,
        }),
      },
    });
    await pickOnIsland(app, "target", other[0]);
    await app.page.locator("#island-pair .language-target", { hasText: other[0] }).waitFor();
    await app.page.keyboard.press("Escape");
    await islandShows(app, "controls");
    await translated(app, c, { sessionId: 2, translated: LINE[other[1]] });
    await app.page.locator(".subtitle-container.visible").waitFor();
    return onFilm(c, app);
  },
  "language-refused": async (c) => {
    const app = await openPicker(c, {
      answers: {
        change_translation_languages: fail({ code: "OCR_UNAVAILABLE", detail: "packMissing" }),
      },
    });
    await pickOnIsland(app, "source", isChinese(c) ? "俄语" : "Russian");
    await app.page.locator("#island-exit-error:not([hidden])").waitFor();
    return onFilm(c, app);
  },
  "island-style": async (c) => {
    const app = await watching(c);
    await click(app, "#settings-button");
    await islandShows(app, "style");
    for (let step = 0; step < 6; step += 1) await app.page.keyboard.press("ArrowRight");
    await app.page.locator("#island-style").getByText(app.say("overlay.light")).click();
    await app.page.locator("#subtitle-plates.light").waitFor({ state: "attached" });
    return onFilm(c, app);
  },
  "home-running": homeShows({ answers: RUNNING }),
  "inside-box": async (c) => {
    const app = await watching(c);
    await app.emit("capture-areas-changed", {
      revision: 2,
      autoFind: false,
      areas: [{ id: 1, plate: 1, origin: "drawn", ...ALMOST_ALL }],
      pins: [],
    });
    await app.page.locator("#translation-island").waitFor({ state: "visible" });
    return onFilm(c, app);
  },
  "engine-stopped": async (c) => {
    const app = await watching(c);
    await translated(app, c, {
      captureId: 2,
      updateId: 2,
      displayState: "temporarilyUnavailable",
      translated: "",
      warnings: ["local_engine: engine_recovery_failed"],
    });
    await islandShows(app, "engineStopped");
    return onFilm(c, app);
  },
  faded: async (c) => {
    const app = await watching(c);
    await fades(app);
    await app.page.locator("#translation-island").waitFor({ state: "hidden" });
    return onFilm(c, app);
  },
  "island-keyboard": async (c) => {
    const app = await keyboardIsland(c);
    await app.page.locator("#translation-island button:focus").waitFor();
    return onFilm(c, app);
  },
  "found-frame": async (c) => {
    const app = await twoAreas(c, {
      areas: [
        { ...REGION, ...FOUND },
        { ...UPPER.region, ...FOUND },
      ],
      autoFind: true,
    });
    await pointTo(app, '[data-plate="2"] .plate-card');
    await app.page.locator('.capture-frame[data-area="2"] .frame-remove').waitFor();
    return onFilm(c, app, LINE.original, TWO_LINES);
  },
  "stop-finding": async (c) => {
    const app = await watching(c, { areas: [{ ...REGION, ...FOUND }], autoFind: true });
    await app.emit("capture-area-suggestion", { kind: "repeatedDelete", region: UPPER.region });
    await islandShows(app, "suggestion");
    return onFilm(c, app, LINE.original, TWO_LINES);
  },

  // Put things where they belong
  "plate-drag": async (c) => {
    const app = await watching(c);
    await dragPlate(app, 1, { x: 700, y: 330 });
    return onFilm(c, app);
  },
  "plate-moved": async (c) => onFilm(c, await movedPlate(c)),
  "plate-keyboard": async (c) => {
    const app = await keyboardIsland(c);
    const plate = app.page.locator(".subtitle-container:focus");
    for (let stop = 0; stop < 12 && !(await plate.count()); stop += 1)
      await app.page.keyboard.press("Tab");
    for (let step = 0; step < 5; step += 1) await app.page.keyboard.press("Shift+ArrowUp");
    await plate.waitFor();
    return onFilm(c, app);
  },
  "plate-reset": async (c) => {
    const app = await movedPlate(c);
    await click(app, ".plate-reset");
    await app.page.locator("#plate-tip:not([hidden])").waitFor();
    return onFilm(c, app);
  },
  "add-area": async (c) => {
    const { x, y, width, height } = UPPER.region;
    const app = await drawing(c, { x: x + width, y: y + height });
    return onFilm(c, app, LINE.original, TWO_LINES);
  },
  "add-too-small": async (c) => {
    const app = await drawing(c, { x: UPPER.region.x + 46, y: UPPER.region.y + 20 });
    await app.page.locator(".area-draw-box[data-small]").waitFor();
    return onFilm(c, app, LINE.original, TWO_LINES);
  },
  "two-areas": async (c) => onFilm(c, await twoAreas(c), LINE.original, TWO_LINES),
  "join-drag": async (c) => onFilm(c, await joining(c), LINE.original, TWO_LINES),
  joined: async (c) => {
    const app = await joining(c);
    await app.page.mouse.up();
    await app.page.locator('[data-plate="1"]').waitFor({ state: "detached" });
    await pointTo(app, ".plate-card");
    await app.page.locator(".plate-split").waitFor();
    return onFilm(c, app, LINE.original, TWO_LINES);
  },
  "all-frames": async (c) => {
    const app = await twoAreas(c, {
      areas: [REGION, { ...UPPER.region, ...FOUND }],
      autoFind: true,
    });
    await click(app, "#island-areas");
    await app.page.locator("#capture-frames[data-all]").waitFor();
    return onFilm(c, app, LINE.original, TWO_LINES);
  },
  "six-areas": async (c) => {
    const extra = [UPPER, ...SIGNS];
    const app = await watching(c, {
      areas: [REGION, ...extra.map(({ region }) => region)],
      lines: [LINE, ...extra],
      answers: { edit_capture_areas: fail("AREA_LIMIT") },
    });
    await click(app, "#island-add-area");
    await drag(app, { x: 480, y: 260 }, { x: 800, y: 330 });
    await app.page.mouse.up();
    await app.page.locator("#area-draw").waitFor({ state: "hidden" });
    return onFilm(c, app, LINE.original, { lines: extra });
  },

  // The film changes
  quiet: async (c) => {
    const app = await watching(c);
    await goesQuiet(app);
    await fades(app);
    return onFilm(c, app, "");
  },
  "quiet-area": async (c) => {
    const app = await watching(c, { autoFind: true });
    await goesQuiet(app);
    await fades(app);
    await app.emit("capture-area-suggestion", { kind: "quietArea", id: 1 });
    await islandShows(app, "suggestion");
    return onFilm(c, app, "");
  },
  "found-place": async (c) => overNextFilm(c, await placeFound(c)),
  redraw: async (c) => {
    const app = await placeFound(c);
    await click(app, "#island-redraw");
    await app.page.locator("#area-draw:not([hidden])").waitFor();
    return overNextFilm(c, app);
  },
  "film-moved": async (c) => overNextFilm(c, await misplaced(c)),
  "area-drag": async (c) => {
    const app = await misplaced(c);
    await drag(app, shifted(0), shifted(0.6));
    return overNextFilm(c, app);
  },
  "area-fits": async (c) => {
    const app = await misplaced(c);
    await drag(app, shifted(0), shifted(1));
    await app.page.mouse.up();
    await app.emit("subtitle-activity", { sessionId: 1, captureId: 30, state: "active" });
    await translated(app, c, { captureId: 31, updateId: 31 });
    await islandShows(app, "controls");
    return overNextFilm(c, app);
  },
  "video-other-screen": async (c) => {
    const app = await watching(c);
    await goesQuiet(app);
    await fades(app);
    return onFilm(c, app, LINE.original, { video: null });
  },
  "screen-changed": async (c) => {
    const app = await watching(c, {
      answers: {
        set_display_notice: () => ({
          deviceId: "display-1",
          bounds: { x: 0, y: 0, ...DESKTOP },
          scaleFactor: 1,
        }),
      },
    });
    await app.emit("overlay-visibility", false);
    await app.emit("display-invalidated", DISPLAY_CHANGED);
    await app.page.locator("#display-notice button:enabled").first().waitFor();
    return onFilm(c, app);
  },
  "screen-changed-home": async (c) => {
    const app = await dailyHome(c, { answers: RUNNING });
    await app.listens("display-invalidated");
    await app.emit("display-invalidated", DISPLAY_CHANGED);
    await app.page.locator(".toast.error").waitFor();
    return app.picture();
  },
  "no-areas": async (c) => {
    const app = await watching(c);
    await pointAt(app, { x: REGION.x + REGION.width - 40, y: REGION.y - 4 });
    await app.page.locator(".frame-remove").waitFor();
    await click(app, ".frame-remove");
    await islandShows(app, "noAreas");
    return onFilm(c, app);
  },

  // Stop
  farewell: async (c) => {
    const app = await watching(c, { answers: { exit_translation: () => PENDING } });
    await app.page.emulateMedia({ reducedMotion: "no-preference" });
    await click(app, "#exit-translation-button");
    await app.emit("overlay-visibility", false);
    await app.page.locator(".island-farewell").waitFor();
    // The goodbye stays for a second between growing and rolling up.
    await app.page.waitForFunction(() =>
      globalThis.document
        .getElementById("translation-island")
        .getAnimations({ subtree: true })
        .every((animation) => animation.playState !== "running"),
    );
    return overFilm(
      c.browser,
      await app.picture({ omitBackground: true, animations: "allow" }),
      LINE.original,
    );
  },
  "exit-stuck": async (c) => {
    const app = await watching(c, {
      answers: { exit_translation: fail("Capture is still stopping. Please retry Stop.") },
    });
    await click(app, "#exit-translation-button");
    await app.page.locator("#island-exit-error:not([hidden])").waitFor();
    return onFilm(c, app);
  },
  "home-stopped": async (c) => {
    const app = await dailyHome(c, { answers: RUNNING });
    await app.listens("translation-exited");
    await app.emit("translation-exited", { returnHome: false });
    await app.sees("Translation stopped");
    return app.picture();
  },
  "tray-notice": async (c) => {
    const app = await dailyHome(c);
    await app.listens("explain-tray");
    await app.emit("explain-tray");
    await app.page.locator(".tray-notice[open]").waitFor();
    return app.picture();
  },
};
