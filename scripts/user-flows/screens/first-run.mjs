// How to reach each screen of docs/user-flows/first-run.json in the real app.
// A key is a node id. Each recipe opens its own page and returns a PNG, so the
// order does not matter and one broken screen does not stop the others.

import { fail, PENDING } from "../native-app.mjs";
import { overFilm, film, DESKTOP, DESKTOP_SCALE, LINE, REGION } from "../scene.mjs";

const WINDOW = { width: 680, height: 500 };
const MODEL_BYTES = 1_133_080_512;
const NPU_BYTES = 112_588_240;
const SETUP_DONE = { "meowcal.setupAcknowledged": "true" };
const isChinese = (c) => c.locale === "zh-CN";
/** What this user picks: Japanese subtitles, translated into their own language. */
const chosen = (c) => ({
  sourceLanguage: "ja-JP",
  targetLanguage: isChinese(c) ? "zh-CN" : "en-US",
});

// Setup

const setup = (c, options = {}) =>
  c.open({ url: "wizard.html", size: WINDOW, settings: chosen(c), ...options });

async function atLanguages(c, options) {
  const app = await setup(c, options);
  await app.press("Continue");
  await app.sees("Choose your languages");
  return app;
}

async function atDownloads(c, options) {
  const app = await atLanguages(c, options);
  await app.press("Continue");
  await app.sees("Review the downloads");
  return app;
}

/** Starts the install and holds it, so that Core's lines set what it shows. */
async function installing(c, { answers, lines = [], choose, ...options } = {}) {
  const app = await atDownloads(c, {
    ...options,
    answers: { wizard_install_engine: () => PENDING, ...answers },
  });
  await choose?.(app);
  await app.page.locator(".model-consent input").check();
  await app.press("Install");
  await app.page.locator('[data-item="model"][data-state]').waitFor();
  for (const line of lines) await app.emit("wizard-output", { line });
  return app;
}

const ENGINE_LINES = [
  "Checking Windows, memory, and storage...",
  "Preparing the bundled translation runtime...",
];
const MODEL_LINES = [
  ...ENGINE_LINES,
  "Translation runtime verified.",
  "Downloading Tencent HY-MT (about 1.1 GB)...",
];
const modelLine = (percent, seconds) =>
  `Model: ${percent}% (ETA: ${seconds}s) [bytes:${Math.round((MODEL_BYTES * percent) / 100)}]`;
const VERIFIED_LINES = [...MODEL_LINES, modelLine(99, 1), "Verifying the HY-MT model..."];
const SAMPLE_LINE = "Warming up and checking a sample translation...";
const INSTALLED_LINES = [...VERIFIED_LINES, SAMPLE_LINE, "Local Translation Engine verified."];

const setupScreen =
  (lines, options = {}) =>
  async (c) => {
    const { answers, choose, settings } = typeof options === "function" ? options(c) : options;
    const app = await installing(c, { lines, answers, choose, ...(settings && { settings }) });
    return app.picture();
  };

/**
 * An install that Core stopped with `error` after reporting `lines`. The native
 * side puts `CORE_` and Core's code before Core's message, which starts with the
 * same code.
 */
const setupProblem = (lines, error, options) => async (c) => {
  let stop;
  const stopped = new Promise((_, reject) => (stop = () => reject(error)));
  stopped.catch(() => {});
  const app = await installing(c, {
    ...options,
    lines,
    answers: { ...options?.answers, wizard_install_engine: () => stopped },
  });
  stop();
  await app.page.locator(".error-box").waitFor();
  return app.picture();
};

const installed = (c, answers = {}) => ({
  wizard_install_engine: () => null,
  wizard_start_service: () => null,
  wizard_test_translation: ({ sourceText }) => {
    const { sampleTranslations: samples } = c.frontend;
    const index = samples["ja-JP"].indexOf(sourceText);
    return { translatedText: samples[chosen(c).targetLanguage][index], latencyMs: 412 };
  },
  ...answers,
});

async function atReady(c) {
  const app = await installing(c, { answers: installed(c) });
  await app.sees("Ready to watch");
  await app.page.locator(".usage-panel").waitFor();
  return app;
}

async function afterInstall(c, answers) {
  const app = await installing(c, { answers: installed(c, answers) });
  await app.page.locator(".error-box").waitFor();
  return app.picture();
}

const wantsRussian = (c) => ({ settings: { ...chosen(c), sourceLanguage: "ru" } });

// Home

const home = (c, options = {}) =>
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
      },
    },
  });

const homeScreen = (options) => async (c) => {
  const app = await home(c, options);
  await app.page.locator(".home-action").waitFor();
  return app.picture();
};

const tourPage = (total, step, open) => async (c) => {
  const app = await home(c);
  await open(app);
  const dialog = app.page.locator("meowcal-feature-tour dialog[open]");
  await dialog.waitFor();
  for (let page = 1; page < step; page += 1)
    await dialog.getByRole("button", { name: app.say("Next"), exact: true }).click();
  await dialog.getByText(app.say("Step {step} of {total}", { step, total })).waitFor();
  return app.picture();
};

/** Page `step` of the tour that opens after a session that translated a line. */
const areasTour = (step) =>
  tourPage(3, step, async (app) => {
    await app.listens("translation-exited");
    await app.emit("translation-update", { ...SESSION, displayState: "translated" });
    await app.emit("translation-exited", { returnHome: true });
  });

const tryFinding = (app) => app.press("Try automatic finding (Beta)");
/** Page `step` of the tour that the link on Home opens. */
const findingTour = (step) => tourPage(4, step, tryFinding);

async function pickSource(app, language) {
  await app.page.locator(".language-source").click();
  await app.page.getByRole("option", { name: language, exact: true }).click();
}

/** Home while `answers` hold the first start open. */
async function starting(c, answers) {
  const app = await home(c, { answers });
  await app.page.locator(".home-action").click();
  return app;
}

// The selector and the overlay cover the whole screen, over the film.

async function selector(c, { answers, box, scene = DESKTOP } = {}) {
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

const SESSION = { sessionId: 1, requestId: "flow", ocrEngine: "ppOcrV6" };

async function overlay(c, { areas = [{ ...REGION, origin: "drawn" }], autoFind = false } = {}) {
  const app = await c.open({
    url: "overlay.html",
    size: DESKTOP,
    scale: DESKTOP_SCALE,
    settings: { ...chosen(c), findSubtitles: autoFind },
    answers: {
      get_capture_areas: () => ({
        revision: 1,
        autoFind,
        areas: areas.map((area, index) => ({ id: index + 1, plate: index + 1, ...area })),
        pins: [],
      }),
    },
  });
  await app.listens("translation-interrupted");
  await app.emit("overlay-visibility", true);
  await app.emit("overlay-preparing", { requestId: "flow", elapsedMs: 0 });
  await app.page.locator('#translation-island[data-state="preparing"]').waitFor();
  return app;
}

async function session(c, options) {
  const app = await overlay(c, options);
  await app.emit("overlay-session-started", { ...SESSION, ...chosen(c) });
  await app.page.locator('#translation-island[data-state="started"]').waitFor();
  return app;
}

const islandShows = (app, state) =>
  app.page.locator(`#translation-island[data-state="${state}"]`).waitFor();

async function translated(app, c, line = {}) {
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

const onFilm = async (c, app, subtitle) =>
  overFilm(c.browser, await app.picture({ omitBackground: true }), subtitle);

export const screens = {
  // Set up
  welcome: async (c) => {
    const app = await setup(c);
    await app.page.locator(".wizard-footer .primary-button:enabled").waitFor();
    return app.picture();
  },
  languages: async (c) => (await atLanguages(c, { settings: {} })).picture(),
  "language-list": async (c) => {
    const app = await atLanguages(c, { settings: {} });
    await app.page.locator(".language-source").click();
    await app.page.getByRole("option").first().waitFor();
    return app.picture();
  },
  downloads: async (c) => {
    const app = await atDownloads(c);
    await app.page.locator(".model-consent input").check();
    return app.picture();
  },
  "settings-unavailable": async (c) => {
    const app = await setup(c, {
      answers: { get_settings: fail("Application startup timed out while loading settings") },
    });
    await app.page.locator(".error-box").waitFor();
    return app.picture();
  },
  terms: async (c) => {
    const app = await atDownloads(c);
    const terms = app.page.locator(".model-disclosure details").first();
    await terms.locator("summary").click();
    await terms.scrollIntoViewIfNeeded();
    return app.picture();
  },
  packs: async (c) => {
    const app = await atDownloads(c);
    await app.page.locator(".setup-readers-toggle").click();
    return app.picture();
  },
  "pack-needed": async (c) => (await atDownloads(c, wantsRussian(c))).picture(),
  snapdragon: async (c) =>
    (
      await atDownloads(c, {
        answers: {
          wizard_downloads: () => ({
            modelBytes: MODEL_BYTES,
            runtimeBundled: true,
            runtimeBytes: null,
            verified: false,
            accelerationBytes: NPU_BYTES,
          }),
        },
      })
    ).picture(),

  // Install the engine
  engine: setupScreen(ENGINE_LINES),
  model: setupScreen([...MODEL_LINES, modelLine(42, 168)]),
  verify: setupScreen(VERIFIED_LINES),
  "engine-check": setupScreen([...VERIFIED_LINES, SAMPLE_LINE]),
  "engine-measure": setupScreen([
    ...INSTALLED_LINES,
    "Checking Automatic translation performance...",
    "Automatic trial: 1/2",
  ]),
  "all-done": async (c) => {
    const app = await installing(c, {
      answers: installed(c, { wizard_start_service: () => PENDING }),
    });
    await app.page.locator('[data-item="model"][data-state="done"]').waitFor();
    return app.picture();
  },
  ready: async (c) => (await atReady(c)).picture(),
  "stats-on": async (c) => {
    const app = await atReady(c);
    await app.page.locator("#usage-switch").click();
    await app.page.locator("#usage-switch:checked:enabled").waitFor();
    return app.picture();
  },
  "waiting-data": setupScreen([
    ...MODEL_LINES,
    modelLine(42, 168),
    "Model download waiting for data.",
  ]),
  "backup-source": setupScreen([...MODEL_LINES, "Model download trying another source."]),
  "pack-download": async (c) => {
    const app = await installing(c, {
      ...wantsRussian(c),
      answers: installed(c, { install_recognition_pack: () => PENDING }),
    });
    const reader = app.page.locator('[data-item^="reader:"]');
    await reader.and(app.page.locator('[data-state="active"]')).waitFor();
    const id = (await reader.getAttribute("data-item")).slice("reader:".length);
    await app.emit("recognition-pack", {
      id,
      state: "progress",
      line: "Recognition pack: 40% (ETA: 12s)",
    });
    return app.picture();
  },
  "npu-skipped": setupScreen(
    [
      ...INSTALLED_LINES,
      "Downloading the optional Snapdragon translation runtime...",
      "The existing translation runtime is ready; Snapdragon acceleration is unavailable.",
    ],
    {
      answers: {
        wizard_downloads: () => ({
          modelBytes: MODEL_BYTES,
          runtimeBundled: true,
          runtimeBytes: null,
          verified: false,
          accelerationBytes: NPU_BYTES,
        }),
      },
    },
  ),
  "pc-unsupported": setupProblem(
    ENGINE_LINES.slice(0, 1),
    "CORE_ENGINE_INCOMPATIBLE: ENGINE_INCOMPATIBLE: at least 8 GB RAM is required",
  ),
  "disk-full": setupProblem(
    ENGINE_LINES.slice(0, 1),
    "CORE_ENGINE_DISK_SPACE: ENGINE_DISK_SPACE: at least 3.0 GB free is required",
  ),
  // Without its file, Core is never registered, and every command that needs it fails.
  "core-missing": setupProblem([], "CORE_NOT_REGISTERED", {
    settings: {},
    answers: {
      get_subtitle_languages: fail("CORE_NOT_REGISTERED"),
      get_ocr_languages: fail("CORE_NOT_REGISTERED"),
      wizard_downloads: () => null,
    },
  }),
  "no-network": setupProblem(
    [...MODEL_LINES, "Model download trying another source."],
    "CORE_ENGINE_DOWNLOAD_REQUEST: ENGINE_DOWNLOAD_REQUEST: Model from www.modelscope.cn: connection failed",
  ),
  damaged: setupProblem(
    VERIFIED_LINES,
    "CORE_ENGINE_MODEL_INTEGRITY_MISMATCH: ENGINE_MODEL_INTEGRITY_MISMATCH: retry Install / Repair",
  ),
  "pack-failed": async (c) => {
    const app = await installing(c, {
      ...wantsRussian(c),
      answers: installed(c, {
        install_recognition_pack: fail(
          "CORE_ENGINE_DOWNLOAD_REQUEST: ENGINE_DOWNLOAD_REQUEST: Recognition pack from www.modelscope.cn: connection failed",
        ),
      }),
    });
    await app.page.locator('[data-item^="reader:"][data-state="failed"]').waitFor();
    return app.picture();
  },
  "engine-failed": (c) =>
    afterInstall(c, {
      wizard_start_service: fail(
        "CORE_ENGINE_ERROR: HY-MT runtime did not become ready within 90 seconds",
      ),
    }),
  "sample-failed": (c) =>
    afterInstall(c, { wizard_test_translation: fail("ENGINE_SAMPLE_TRANSLATION_FAILED") }),

  // Home for the first time
  "tour-find-1": findingTour(1),
  "tour-find-2": findingTour(2),
  "tour-find-3": findingTour(3),
  "tour-find-4": findingTour(4),
  home: homeScreen(),
  "find-setting": async (c) => {
    const app = await home(c);
    await tryFinding(app);
    await app.press("Skip");
    await app.page.locator("[data-setting=find-subtitles] input.switch:focus").waitFor();
    return app.picture();
  },
  "home-find": homeScreen({ settings: { findSubtitles: true } }),
  "reader-offer": async (c) => {
    const app = await home(c);
    await pickSource(app, isChinese(c) ? "俄语" : "Russian");
    await app.page.locator("#reader-offer[open]").waitFor();
    return app.picture();
  },
  "reader-missing": homeScreen({ settings: { sourceLanguage: "ru" } }),
  "needs-repair": homeScreen({
    answers: {
      feedback_preview: () => PENDING,
      get_engine_status: () => ({ phase: "notInstalled", serviceRunning: false }),
      refresh_engine_status: () => ({ phase: "notInstalled", serviceRunning: false }),
    },
  }),

  // Translate the first line
  select: async (c) => (await selector(c)).picture(),
  selected: async (c) => (await selector(c, { box: REGION })).picture(),
  "select-enter": async (c) => {
    const app = await selector(c);
    await app.page.keyboard.press("Enter");
    await app.page.locator("#action-buttons.visible").waitFor();
    return app.picture();
  },
  "select-screens": async (c) =>
    (
      await selector(c, {
        answers: { get_display_context: () => ({ multipleDisplays: true, region: null }) },
      })
    ).picture(),
  "too-small": async (c) =>
    (await selector(c, { box: { x: 420, y: 540, width: 34, height: 12 } })).picture(),
  preparing: async (c) => {
    const app = await overlay(c);
    await app.emit("overlay-preparing", { requestId: "flow", elapsedMs: 8100 });
    return onFilm(c, app);
  },
  measuring: async (c) => {
    const waits = { phase: "notRunning" };
    const app = await starting(c, {
      refresh_engine_status: () => waits,
      make_engine_ready: () => PENDING,
    });
    await app.listens("engine-ready-progress");
    await app.emit("engine-ready-progress", "Automatic trial: 1/2");
    await app.sees("Testing translation performance · option {part} of {total}", {
      part: 1,
      total: 2,
    });
    return app.picture();
  },
  "npu-offer": async (c) => {
    const app = await starting(c, {
      automatic_profile: () => ({
        offer: true,
        canDownload: true,
        canCalibrate: false,
        downloadBytes: NPU_BYTES,
        selected: null,
      }),
    });
    await app.page.locator("#acceleration-offer[open]").waitFor();
    return app.picture();
  },
  "start-failed": async (c) => {
    const app = await overlay(c);
    await app.emit("overlay-preparation-failed", {
      requestId: "flow",
      message: "The local translation engine is not ready yet.",
    });
    await islandShows(app, "failed");
    return onFilm(c, app);
  },
  started: async (c) => onFilm(c, await session(c)),
  waiting: async (c) => {
    const app = await session(c);
    await islandShows(app, "waiting");
    return onFilm(c, app, "");
  },
  "first-translation": async (c) => {
    const app = await session(c);
    await translated(app, c);
    await islandShows(app, "controls");
    return onFilm(c, app);
  },
  finding: async (c) => {
    const app = await session(c, { areas: [], autoFind: true });
    await islandShows(app, "finding");
    return onFilm(c, app, "");
  },
  found: async (c) => {
    const app = await session(c, { areas: [{ ...REGION, origin: "found" }], autoFind: true });
    await translated(app, c);
    await islandShows(app, "controls");
    return onFilm(c, app);
  },
  "tour-areas-1": areasTour(1),
  "tour-areas-2": areasTour(2),
  "tour-areas-3": areasTour(3),
  "yellow-border": async (c) => {
    const app = await home(c, {
      answers: {
        is_translation_running: () => true,
        get_active_reader: () => null,
        get_display_context: () => ({
          multipleDisplays: false,
          region: REGION,
          lastAreas: true,
          captureBorder: true,
        }),
      },
    });
    await app.page.locator(".capture-border-hint").waitFor();
    return app.picture();
  },
  slow: async (c) => {
    const app = await session(c);
    for (const captureId of [1, 2])
      await translated(app, c, { captureId, updateId: captureId, totalMs: 9200, slow: true });
    await islandShows(app, "slow");
    return onFilm(c, app);
  },
  "nothing-read": async (c) => {
    const app = await session(c);
    await islandShows(app, "waiting");
    await app.page.locator("#capture-frames.faded").waitFor();
    return onFilm(c, app);
  },
  "reader-stopped": async (c) => {
    const app = await session(c);
    await translated(app, c);
    await app.emit("capture-status", {
      sessionId: 1,
      isError: true,
      message: "Text recognition is not responding. Return to Home and restart translation.",
      faultCode: "OCR_FAILED",
    });
    await islandShows(app, "interrupted");
    return onFilm(c, app);
  },
};
