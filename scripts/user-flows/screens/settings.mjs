// How to reach each screen of docs/user-flows/settings.json in the real app.
// This person has used the app before: the tours are over, and the last session
// left a subtitle area.

import {
  chosen,
  home,
  islandShows,
  isChinese,
  onFilm,
  pickSource,
  session,
  translated,
} from "../app-states.mjs";
import { defaultShortcuts as KEYS, fail, PENDING, shortcutStatus } from "../native-app.mjs";
import { REGION } from "../scene.mjs";

export { sketches } from "../sketches/settings.mjs";

const NPU_BYTES = 112_588_240;
// An error asks for the feedback preview in the background.
const REPORT = { feedback_preview: () => PENDING };
const NO_HOST =
  "error sending request: client error (Connect): dns error: No such host is known. (os error 11001)";
// Core names the site that failed last first.
const OFFLINE = `CORE_ENGINE_DOWNLOAD_REQUEST: ${["www.modelscope.cn", "huggingface.co"]
  .map((host) => `ENGINE_DOWNLOAD_REQUEST: Recognition pack from ${host}: ${NO_HOST}`)
  .join("; ")}`;

/** What Core measured on this PC. */
const profile = (changes) => ({
  offer: false,
  canDownload: false,
  canCalibrate: true,
  cpuLocked: false,
  downloadBytes: 0,
  selected: "gpu",
  ...changes,
});

const used = (c, { answers, storage, ...options } = {}) =>
  home(c, {
    ...options,
    storage: {
      "meowcal.setupAcknowledged": "true",
      "meowcal.featureTour.subtitleAreas.v1": "1",
      "meowcal.featureTour.findSubtitles.v1": "1",
      ...storage,
    },
    answers: {
      get_capture_region: () => REGION,
      get_display_context: () => ({
        multipleDisplays: false,
        region: REGION,
        lastAreas: true,
        captureBorder: false,
      }),
      automatic_profile: () => profile(),
      ...answers,
    },
  });

const WHILE_TRANSLATING = {
  is_translation_running: () => true,
  get_active_reader: () => null,
};

/** Leaves the pointer where it highlights nothing. */
const restPointer = (app) => app.page.mouse.move(2, 250);

async function centre(app, locator) {
  await locator.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await restPointer(app);
}
async function toTop(app, locator) {
  await locator.evaluate((element) => element.scrollIntoView({ block: "start" }));
  await restPointer(app);
}

// Home

const usedHome = (options) => async (c) => {
  const app = await used(c, typeof options === "function" ? options(c) : options);
  await app.page.locator(".home-action").waitFor();
  return app.picture();
};

async function sourceList(c, text) {
  const app = await used(c, {
    storage: { "meowcal.recentLanguages.source": JSON.stringify(["ja", "en", "ko"]) },
  });
  const source = app.page.locator(".language-source");
  if (text === undefined) await source.click();
  else {
    await source.focus();
    await app.page.keyboard.type(text);
  }
  await app.page.locator(".language-panel:popover-open").waitFor();
  await restPointer(app);
  return app;
}

/** Home after the user picked Russian, which only a downloaded reader can read. */
async function russian(c, answers) {
  const app = await used(c, { answers });
  await pickSource(app, isChinese(c) ? "俄语" : "Russian");
  await app.page.locator("#reader-offer[open]").waitFor();
  return app;
}
const accept = (app) => app.page.locator("#reader-offer .primary-button").click();

// Subtitle style

async function style(c, options) {
  const app = await used(c, options);
  await app.press("Subtitle style");
  await app.page.locator(".subtitle-preview").waitFor();
  return app;
}

/** Subtitle style after a new text size that Windows does not let the app save. */
async function unsaved(c, answers) {
  const denied = isChinese(c) ? "拒绝访问。" : "Access is denied.";
  const app = await style(c, {
    answers: {
      ...REPORT,
      save_settings: fail(
        `SETTINGS_NOT_SAVED: Failed to replace config.json in the app data folder: ${denied} (os error 5)`,
      ),
      ...answers,
    },
  });
  await styleSlider(app, 0).fill("40");
  await app.page.locator(".toast.warning").waitFor();
  return app;
}
const styleSlider = (app, index) => app.page.locator(".appearance-page .slider").nth(index);

// Settings

async function settings(c, section, options) {
  const app = await used(c, options);
  await app.press("Settings");
  if (section !== "General") await app.press(section);
  await app.page.locator('.settings-nav-item[aria-current="page"]').waitFor();
  return app;
}

const section = (name, options) => async (c) => (await settings(c, name, options)).picture();
const row = (app, key) => app.page.locator(".list-row").filter({ hasText: app.say(key) });

/** Turns on a switch and brings its row to the middle of the page. */
async function turnOn(app, key) {
  // Another row can name this one in its own text.
  const setting = row(app, key).first();
  await setting.locator("input.switch").click();
  await setting.locator("input.switch:checked").waitFor();
  await centre(app, setting);
}

/** Settings after `chord` was pressed in the field for selecting an area. */
async function pressShortcut(c, chord, answer) {
  let config = KEYS;
  const app = await settings(c, "Shortcuts", {
    answers: {
      get_translation_shortcuts: () => shortcutStatus(config),
      set_translation_shortcuts: ({ config: next }) => {
        answer?.();
        config = next;
        return shortcutStatus(config);
      },
    },
  });
  await app.page.locator(".shortcut-input").first().focus();
  await app.page.keyboard.press(chord);
  return app;
}

const shortcutError = (chord, code) => async (c) => {
  const app = await pressShortcut(c, chord, fail(code));
  await app.page.getByRole("alert").waitFor();
  return app.picture();
};

/** Engine while Core works on `action`. */
async function measuring(c, view, button, line) {
  const app = await settings(c, "Engine", {
    answers: {
      get_recognition_packs: () => packList(c),
      automatic_profile: ({ action }) => (action ? PENDING : view),
    },
  });
  await app.page.locator(".automatic-settings").getByText(button(app), { exact: true }).click();
  await app.page.locator(".toast.notice").waitFor();
  await app.emit("automatic-progress", line);
  return app;
}
const snapdragon = profile({ canDownload: true, downloadBytes: NPU_BYTES, selected: "cpu" });
const downloadButton = (app) =>
  app.say("Download acceleration ({size} MiB)", { size: Math.ceil(NPU_BYTES / 1048576) });

/** Core's list of packs, with the files that this PC has. */
function packList(c, installed = []) {
  const tags = new Map();
  const packs = new Map();
  for (const language of c.frontend.catalog)
    for (const reader of language.readers)
      if (reader.kind === "pack") {
        tags.set(reader.id, [...(tags.get(reader.id) ?? []), language.tag]);
        packs.set(reader.id, reader.size);
      }
  return {
    packs: [...packs].map(([id, size]) => ({
      id,
      size,
      installed: installed.includes(id),
      tags: tags.get(id),
      license: "Apache-2.0",
    })),
    installing: null,
  };
}

async function packs(c, { installed, answers } = {}) {
  const app = await settings(c, "Engine", {
    answers: { get_recognition_packs: () => packList(c, installed), ...answers },
  });
  const list = app.page.locator("meowcal-recognition-packs");
  await list.locator(".list-row").nth(1).waitFor();
  return { app, list, russian: list.locator(".list-row", { hasText: language(c, "ru") }) };
}
const language = (c, tag) => new Intl.DisplayNames([c.locale], { type: "language" }).of(tag);

const PRESETS = [
  ["openai", "OpenAI", "gpt-6-luna"],
  ["anthropic", "Anthropic", "claude-haiku-5-5"],
  ["deepseek", "DeepSeek", "deepseek-flash"],
  ["gemini", "Google Gemini", "gemini-3.5-flash-lite"],
  ["custom", "Custom", ""],
].map(([id, label, defaultModel]) => ({
  id,
  label,
  defaultModel,
  models: defaultModel ? [defaultModel] : [],
}));

/** Translation with cloud name recognition on, and `check` as the provider's answer. */
async function cloudNames(c, check) {
  let saved = false;
  const app = await settings(c, "Translation", {
    answers: {
      name_cloud_presets: () => PRESETS,
      name_cloud_key_status: () => saved,
      name_cloud_key_save: () => void (saved = true),
      name_cloud_check: () => check,
    },
  });
  await turnOn(app, "Improve name recognition with cloud AI");
  const key = app.page.locator("#name-cloud-key");
  await app.page.locator("#name-cloud-key:enabled").waitFor();
  if (check) {
    await key.fill("example-key");
    await app.press("Save");
    await app.sees("Saved on this PC");
    await app.press("Check");
    await app.page.locator(".name-cloud-result").waitFor();
  }
  await centre(app, app.page.locator(check ? ".name-cloud-result" : "meowcal-name-cloud"));
  return app.picture();
}

const usage = (status) => ({
  usage_status: () => ({ available: true, enabled: false, ask: false, ...status }),
});
const SUMMARY = JSON.stringify({
  schema: 3,
  installation: { month: "2026-12", id: "a47cf82b-352c-4b8c-99d7-aa27325c2bd6" },
  summary: "7c1f0a52-3e0b-4d43-9a55-0d6f2b8f61c4",
  sessions: [
    {
      version: "0.18.2",
      arch: "x64",
      source: "ja",
      target: "zh-Hans",
      profile: "automatic",
      reader: "ppocr-v6",
      routing: "default",
      backend: "gpu",
      fallback: "none",
      latency: [0, 2, 0, 0, 0, 0, 0],
      errorCounts: {
        CAPTURE_FAILED: 0,
        DISPLAY_CHANGED: 0,
        OCR_FAILED: 0,
        OVERLAY_SEND_FAILED: 0,
        TRANSLATION_FAILED: 0,
        TRANSLATION_TIMEOUT: 1,
      },
    },
  ],
});

// While a translation is running

async function live(c, options) {
  const app = await session(c, options);
  await translated(app, c);
  await islandShows(app, "controls");
  return app;
}

async function islandPicker(c, answers) {
  const app = await live(c, { answers });
  await app.page.locator("#island-pair .language-source").click();
  await app.page.getByRole("listbox").waitFor();
  return app;
}

export const screens = {
  // Languages on Home
  home: usedHome(),
  "language-list": async (c) => (await sourceList(c)).picture(),
  "home-pair": async (c) => {
    const app = await used(c);
    await pickSource(app, language(c, "fr"));
    await app.page.locator(".language-source", { hasText: language(c, "fr") }).waitFor();
    return app.picture();
  },
  "language-search": async (c) => (await sourceList(c, "fr")).picture(),
  "language-none": async (c) => {
    const app = await sourceList(c);
    await app.page.locator(".language-panel:popover-open input").fill(language(c, "vi"));
    await app.sees("No matching languages");
    return app.picture();
  },
  "pair-collision": async (c) => {
    const app = await used(c);
    await app.page.locator(".language-source").click();
    await app.page.locator(`[role=option][id$="-${chosen(c).targetLanguage}"]:visible`).click();
    await app.page.locator(".language-panel:popover-open").waitFor({ state: "hidden" });
    return app.picture();
  },
  "reader-offer": async (c) => (await russian(c)).picture(),
  "reader-waits": async (c) => {
    const app = await russian(c);
    await app.press("Not now");
    await app.sees("Install the subtitle reader");
    return app.picture();
  },
  "reader-download": async (c) => {
    const app = await russian(c, { install_source_pack: () => PENDING });
    await accept(app);
    await app.page.locator(".toast.notice").waitFor();
    return app.picture();
  },
  "reader-failed": async (c) => {
    const app = await russian(c, { ...REPORT, install_source_pack: fail(OFFLINE) });
    await accept(app);
    await app.page.locator(".toast.error").waitFor();
    return app.picture();
  },
  "swap-blocked": async (c) => {
    const app = await used(c, { settings: { targetLanguage: "vi" } });
    await app.page.locator(".language-swap").hover();
    await app.page.getByRole("tooltip").waitFor();
    return app.picture();
  },
  "settings-unreadable": async (c) => {
    const late = fail("Application startup timed out while loading settings");
    const app = await used(c, {
      answers: {
        get_settings: late,
        get_capture_region: late,
        get_display_context: late,
        get_translation_shortcuts: late,
      },
    });
    await app.page.locator(".toast.error").waitFor();
    return app.picture();
  },

  // Subtitle style
  style: async (c) => (await style(c)).picture(),
  "style-size": async (c) => {
    const app = await style(c);
    await styleSlider(app, 0).fill("40");
    return app.picture();
  },
  "style-color": async (c) => {
    const app = await style(c);
    await app.page.locator(".appearance-page .ink-choice").nth(1).click();
    return app.picture();
  },
  "style-light": async (c) => {
    const app = await style(c);
    await app.press("Light");
    return app.picture();
  },
  "style-opacity": async (c) => {
    const app = await style(c);
    await styleSlider(app, 1).fill("0");
    return app.picture();
  },
  "style-position": async (c) => {
    const app = await style(c);
    await app.page.locator("meowcal-choice-menu button").click();
    await app.page.locator("meowcal-choice-menu [popover]:popover-open").waitFor();
    await restPointer(app);
    return app.picture();
  },
  "style-cover": async (c) => {
    const { overlay } = c.frontend.defaultSettings;
    const app = await live(c, {
      settings: { overlay: { ...overlay, plateInitialPosition: "cover" } },
    });
    return onFilm(c, app);
  },
  "save-failed": async (c) => (await unsaved(c)).picture(),
  "start-unsaved": async (c) => {
    const app = await unsaved(c);
    await app.press("Home");
    await app.page.locator(".home-last-action").click();
    await app.sees("Subtitles are live");
    await restPointer(app);
    return app.picture();
  },

  // General and Translation
  general: section("General"),
  theme: async (c) => {
    const app = await settings(c, "General");
    await app.page.locator(".family-card").nth(1).click();
    await app.page.locator('html[data-theme="minimal-dark"]:not(.theme-fading)').waitFor();
    return app.picture();
  },
  "app-language": async (c) => {
    const app = await settings(c, "General", { answers: { set_ui_language: () => null } });
    const other = isChinese(c) ? "en" : "zh-CN";
    await app.page.locator(".settings-pane select").selectOption(other);
    await app.page.locator(`html[lang="${other}"]`).waitFor();
    return app.picture();
  },
  translation: section("Translation"),
  "find-on": async (c) => {
    const app = await settings(c, "Translation");
    await turnOn(app, "Find subtitles automatically");
    return app.picture();
  },
  "find-limit": async (c) => {
    const app = await settings(c, "Translation", { settings: { findSubtitles: true } });
    const menu = app.page.locator("[data-setting=find-subtitles] meowcal-choice-menu");
    await centre(app, menu);
    await menu.locator("button").click();
    await menu.locator("[popover]:popover-open").waitFor();
    await restPointer(app);
    return app.picture();
  },
  compatibility: async (c) => {
    const app = await settings(c, "Translation");
    await app.page.locator(".settings-pane select").first().selectOption("compatibility");
    await app.sees("Windows OCR and CPU translation, for graphics drivers that misbehave");
    return app.picture();
  },
  "windows-language": usedHome((c) => ({ settings: windowsReader(c) })),
  "windows-failed": async (c) => {
    const app = await used(c, {
      settings: windowsReader(c),
      answers: { install_ocr_language: () => ({ status: "failed", code: "0x800F081F" }) },
    });
    await app.page.locator(".home-action").click();
    await app.page.locator(".support-line").waitFor();
    return app.picture();
  },
  advanced: async (c) => {
    const app = await settings(c, "Translation");
    const details = app.page.locator(".settings-pane details");
    await details.locator("summary").click();
    await details.locator("select").first().selectOption("windows");
    await row(app, "Recognition quality").waitFor();
    await details.evaluate((element) => element.scrollIntoView({ block: "end" }));
    return app.picture();
  },
  recordings: async (c) => {
    const app = await settings(c, "Translation");
    await turnOn(app, "Show overlay in recordings and streams");
    return app.picture();
  },
  "cloud-on": (c) => cloudNames(c),
  "cloud-connected": (c) => cloudNames(c, "ok"),
  "cloud-refused": (c) => cloudNames(c, "refused"),

  // Shortcuts and Engine
  shortcuts: section("Shortcuts"),
  "shortcut-new": async (c) => {
    const app = await pressShortcut(c, "Control+Alt+s");
    await app.page.waitForFunction(
      () => globalThis.document.querySelector(".shortcut-input").value === "Ctrl+Alt+S",
    );
    return app.picture();
  },
  "shortcuts-off": section("Shortcuts", {
    answers: {
      get_translation_shortcuts: () => shortcutStatus({ ...KEYS, enabled: false }),
    },
  }),
  "shortcut-ignored": async (c) => {
    const app = await pressShortcut(c, "s");
    await app.page.getByRole("alert").waitFor();
    return app.picture();
  },
  "shortcut-duplicate": shortcutError("Control+Alt+t", "DUPLICATE_SHORTCUT"),
  "shortcut-taken": shortcutError("Control+Alt+a", "SELECT_SHORTCUT_IN_USE"),
  "shortcut-lost": section("Shortcuts", {
    answers: {
      get_translation_shortcuts: () =>
        shortcutStatus(KEYS, { savedError: "SAVED_SHORTCUT_IN_USE" }),
    },
  }),
  engine: async (c) => (await packs(c)).app.picture(),
  "engine-tested": async (c) => {
    const app = await settings(c, "Engine", {
      answers: {
        get_recognition_packs: () => packList(c),
        wizard_test_translation: () => ({ translatedText: "…", latencyMs: 412 }),
      },
    });
    await app.press("Test");
    await app.page.locator(".engine-test", { hasText: "412 ms" }).waitFor();
    return app.picture();
  },
  calibrating: async (c) => {
    const app = await measuring(
      c,
      profile(),
      (page) => page.say("Recalibrate"),
      "Checking Automatic translation performance...",
    );
    await app.sees("Checking translation performance…");
    return app.picture();
  },
  snapdragon: async (c) => {
    const { app } = await packs(c, { answers: { automatic_profile: () => snapdragon } });
    await app.page.getByRole("button", { name: downloadButton(app) }).waitFor();
    return app.picture();
  },
  "snapdragon-download": async (c) => {
    const app = await measuring(c, snapdragon, downloadButton, "Acceleration 1/2: 42% (ETA: 35s)");
    await app.page.locator(".toast").getByText("42%").waitFor();
    return app.picture();
  },
  "snapdragon-failed": async (c) => {
    const { app } = await packs(c, {
      answers: {
        automatic_profile: ({ action }) => {
          if (action) throw "CORE_ENGINE_DOWNLOAD_REQUEST: ENGINE_DOWNLOAD_REQUEST";
          return snapdragon;
        },
      },
    });
    await app.page.getByRole("button", { name: downloadButton(app) }).click();
    await app.page.getByRole("alert").waitFor();
    return app.picture();
  },
  "engine-cpu-locked": async (c) => {
    const { app } = await packs(c, {
      answers: {
        automatic_profile: () => profile({ canCalibrate: false, cpuLocked: true, selected: null }),
      },
    });
    return app.picture();
  },
  "check-repair": async (c) => {
    const app = await settings(c, "Engine", {
      answers: { get_recognition_packs: () => packList(c), check_repair: () => PENDING },
    });
    await app.press("Check & Repair");
    await app.page.locator("meowcal-repair dialog[open]").waitFor();
    return app.picture();
  },
  packs: async (c) => {
    const { app, list } = await packs(c);
    await toTop(app, list);
    return app.picture();
  },
  "pack-download": async (c) => {
    const {
      app,
      list,
      russian: pack,
    } = await packs(c, {
      answers: { install_recognition_pack: () => PENDING },
    });
    await pack.getByRole("button").click();
    await app.emit("recognition-pack", {
      id: "eslav",
      state: "progress",
      line: "Recognition pack: 40% (ETA: 12s)",
    });
    await pack.locator('progress[value="40"]').waitFor();
    await toTop(app, list);
    return app.picture();
  },
  "pack-installed": async (c) => {
    const { app, russian: pack } = await packs(c, { installed: ["eslav"] });
    await centre(app, pack);
    return app.picture();
  },
  "pack-failed": async (c) => {
    const { app, russian: pack } = await packs(c, {
      answers: { install_recognition_pack: fail(OFFLINE) },
    });
    await pack.getByRole("button").click();
    await pack.locator(".pack-failure").waitFor();
    await centre(app, pack);
    return app.picture();
  },
  "pack-damaged": async (c) => {
    const { app, russian: pack } = await packs(c, {
      installed: ["eslav"],
      answers: {
        check_repair: () => ({
          translation: { state: "healthy" },
          recognition: { state: "healthy" },
          acceleration: { state: "healthy" },
          recognitionPacks: [{ id: "eslav", tags: ["ru", "uk"], state: "needsDownload" }],
        }),
      },
    });
    await app.press("Check & Repair");
    const dialog = app.page.locator("meowcal-repair dialog[open]");
    await dialog.getByRole("button", { name: app.say("Download needed files") }).waitFor();
    await dialog.getByRole("button", { name: app.say("Close"), exact: true }).click();
    await pack.getByText(app.say("Needs repair")).waitFor();
    await centre(app, pack);
    return app.picture();
  },
  "packs-unreadable": async (c) => {
    const app = await settings(c, "Engine", {
      answers: { get_recognition_packs: fail("CORE_REQUEST_TIMEOUT") },
    });
    await app.sees("Could not refresh the recognition languages.");
    return app.picture();
  },

  // Privacy, Logs, Help and About
  privacy: section("Privacy", { answers: usage() }),
  "stats-details": async (c) => {
    const app = await settings(c, "Privacy", {
      answers: { ...usage(), usage_preview: () => null },
    });
    await app.press("Usage details");
    await app.sees("Only usage statistics are shared");
    return app.picture();
  },
  "stats-summary": async (c) => {
    const app = await settings(c, "Privacy", {
      answers: { ...usage(), usage_choose: () => null, usage_preview: () => SUMMARY },
    });
    await app.page.locator("#usage-switch").click();
    await app.page.locator("#usage-switch:checked:enabled").waitFor();
    await app.press("Usage details");
    await app.page.locator(".usage-raw summary").click();
    await restPointer(app);
    return app.picture();
  },
  "stats-unavailable": section("Privacy", { answers: usage({ available: false }) }),
  "stats-failed": async (c) => {
    const app = await settings(c, "Privacy", {
      answers: { ...usage(), usage_choose: fail("USAGE_UNAVAILABLE") },
    });
    await app.page.locator("#usage-switch").click();
    await app.sees("Couldn’t save your choice. Try again.");
    return app.picture();
  },
  logs: section("Logs"),
  "logs-verbose": async (c) => {
    const app = await settings(c, "Logs");
    await app.page.locator(".settings-pane select").selectOption("verbose");
    return app.picture();
  },
  developer: async (c) => {
    const app = await settings(c, "Logs");
    await app.page.locator(".settings-pane summary").click();
    await turnOn(app, "Developer mode");
    await app.sees("Engine phase");
    return app.picture();
  },
  help: section("Help"),
  about: async (c) =>
    (
      await settings(c, "About", {
        settings: { autoCheckUpdates: true, lastUpdateCheckTimeMs: Date.now() },
      })
    ).picture(),
  terms: async (c) => {
    const app = await settings(c, "About");
    const terms = app.page.locator(".about-terms");
    await terms.locator("summary").first().click();
    await toTop(app, terms);
    return app.picture();
  },
  feedback: async (c) => {
    const app = await settings(c, "About", {
      answers: {
        feedback_preview: () => ({
          snapshotId: "flow",
          receiverOrigin: "https://feedback.example",
          version: "0.18.2",
          windows: "Windows 11",
          stages: [],
          materials: [],
        }),
      },
    });
    await app.press("Send feedback");
    await app.page.locator("meowcal-feedback dialog[open]").waitFor();
    return app.picture();
  },
  "home-changed": usedHome({
    settings: { sourceLanguage: "fr-FR", findSubtitles: true },
    answers: {
      get_translation_shortcuts: () => shortcutStatus({ ...KEYS, selectArea: "Ctrl+Alt+S" }),
    },
  }),

  // While a translation is running
  live: async (c) => onFilm(c, await live(c)),
  "island-style": async (c) => {
    const app = await live(c);
    await app.page.locator("#settings-button").click();
    await islandShows(app, "style");
    return onFilm(c, app);
  },
  "island-languages": async (c) => onFilm(c, await islandPicker(c)),
  "island-failed": async (c) => {
    const app = await islandPicker(c, {
      change_translation_languages: fail({ code: "OCR_UNAVAILABLE", detail: "packMissing" }),
    });
    await app.page.getByRole("option", { name: language(c, "ru"), exact: true }).click();
    await app.page.locator("#island-exit-error:not([hidden])").waitFor();
    return onFilm(c, app);
  },
  "home-running": async (c) => {
    const app = await used(c, { answers: WHILE_TRANSLATING });
    await app.sees("Stop translation");
    return app.picture();
  },
  "settings-running": async (c) => {
    const { app } = await packs(c, { installed: ["korean"], answers: WHILE_TRANSLATING });
    return app.picture();
  },
};

/** The Compatibility profile with a source language that Windows cannot read yet. */
function windowsReader(c) {
  const { translation } = c.frontend.defaultSettings;
  return {
    ...chosen(c),
    sourceLanguage: "fr-FR",
    translation: {
      localEngine: { model: "hy-mt", timeoutMs: 30000, cpuOnly: true },
      ocr: { ...translation.ocr, engine: "windows", choice: "compatibility" },
    },
  };
}
