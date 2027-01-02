// Opens the real frontend in a browser page and answers for the native side, so
// that a screen can be shown in any state. Nothing is captured or translated.

import { fileURLToPath } from "node:url";
import path from "node:path";
import { createServer, normalizePath } from "vite";

export const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));

/** Answers that never arrive keep the app in the state that waits for them. */
export const PENDING = new Promise(() => {});

/** The app rejects native errors as plain strings; `fail` does the same. */
export const fail = (message) => () => {
  throw message;
};

/** Serves the frontend of `root`, which can be another checkout of the app. */
export async function startFrontend(root = repositoryRoot) {
  const server = await createServer({
    configFile: false,
    root: path.join(root, "src"),
    publicDir: false,
    logLevel: "error",
    server: { host: "127.0.0.1", port: 0, fs: { allow: [root, repositoryRoot] } },
  });
  await server.listen();
  const load = (file) =>
    server.ssrLoadModule(path.posix.join("/@fs/", normalizePath(path.join(root, file))));
  const { messages } = await server.ssrLoadModule("/i18n/index.ts");
  const { defaultSettings } = await server.ssrLoadModule("/ui/settings-defaults.ts");
  const { sampleTranslations } = await server.ssrLoadModule("/ui/sample-translations.ts");
  const { subtitleCatalog } = await load("frontend-tests/subtitle-catalog.ts");
  return {
    origin: server.resolvedUrls.local[0],
    messages,
    defaultSettings,
    sampleTranslations,
    catalog: subtitleCatalog,
    close: () => server.close(),
  };
}

const MONITOR = {
  deviceId: "display-1",
  bounds: { x: 0, y: 0, width: 1280, height: 720 },
  scaleFactor: 1,
};

export const defaultShortcuts = {
  enabled: true,
  selectArea: "Ctrl+Alt+R",
  startSaved: "Ctrl+Alt+T",
};

export function shortcutStatus(config, { selectError = null, savedError = null } = {}) {
  return {
    config,
    selectActive: config.enabled && !selectError,
    savedActive: config.enabled && !savedError,
    selectError,
    savedError,
    error: null,
  };
}

// What a PC answers on a first run. A screen overrides only what it is about.
function defaultAnswers(frontend, locale, settings) {
  return {
    get_settings: () => settings,
    save_settings: ({ settings: next }) => void Object.assign(settings, next),
    get_system_ui_language: () => locale,
    get_subtitle_languages: () => frontend.catalog,
    get_ocr_languages: () => (locale === "zh-CN" ? ["zh-Hans-CN", "en-US"] : ["en-US"]),
    wizard_existing_engine: () => false,
    wizard_downloads: () => ({
      modelBytes: 1_133_080_512,
      runtimeBundled: true,
      runtimeBytes: null,
      verified: false,
      accelerationBytes: null,
    }),
    // A profile that was never asked: Setup asks, and Home too until either is answered.
    usage_status: ({ prompt }) => ({
      available: true,
      enabled: false,
      ask: prompt,
      installation_consent: false,
      lines_consent: false,
    }),
    usage_choose: () => null,
    usage_theme: () => null,
    usage_invitation_shown: () => true,
    get_engine_status: () => ({ phase: "ready", serviceRunning: true }),
    refresh_engine_status: () => ({ phase: "ready", serviceRunning: true }),
    make_engine_ready: () => ({ phase: "ready", serviceRunning: true }),
    get_capture_region: () => null,
    get_display_context: () => ({
      multipleDisplays: false,
      region: null,
      lastAreas: false,
      captureBorder: false,
    }),
    get_translation_shortcuts: () => shortcutStatus(defaultShortcuts),
    is_translation_running: () => false,
    installed_from_msi: () => false,
    // Null means that this version is the latest.
    check_update: () => null,
    record_update_check: () => null,
    record_automatic_update_check: () => null,
    show_main_after_setup: () => null,
    automatic_profile: () => null,
    prepare_translation: () => null,
    start_translation: () => null,
    request_area_selection: ({ requestId }) => ({
      requestId,
      region: { x: 300, y: 528, width: 680, height: 60 },
      startTranslation: true,
    }),
    get_area_selection_request: () => ({ requestId: "flow", startTranslation: true }),
    get_subtitle_plate: () => ({ monitor: MONITOR, captureExcluded: true }),
    set_overlay_surfaces: () => null,
    set_overlay_click_through: () => null,
    feedback_overlay_received: () => null,
    feedback_release: () => null,
    feedback_withdraw: () => null,
    feedback_pending: () => [],
  };
}

/** Runs in the page before any script of the app. */
function installNativeSide({ version, identifier, storage }) {
  /* global window */
  const listeners = new Map();
  for (const [key, value] of Object.entries(storage)) window.localStorage.setItem(key, value);
  // The Home heading depends on the hour and on chance.
  Date.prototype.getHours = () => 20;
  Math.random = () => 0.5;
  const emit = (name, payload) => {
    for (const callback of listeners.get(name) ?? []) callback({ payload });
  };
  const native = {
    isMaximized: async () => false,
    minimize: async () => {},
    toggleMaximize: async () => {},
    close: async () => {},
    hide: async () => {},
    setFocus: async () => {},
    setBackgroundColor: async () => {},
    scaleFactor: async () => 1,
    innerPosition: async () => ({ x: 0, y: 0 }),
  };
  const invoke = async (command, args) => {
    // A channel stays in the page. `channel` sends to the newest one.
    const { onEvent, ...rest } = args ?? {};
    if (onEvent) window.nativeSide.channel = (message) => onEvent.onmessage(message);
    const { value, error } = await window.answerNativeCommand(command, rest);
    if (error !== undefined) throw error;
    return value;
  };
  class Update {
    constructor(metadata) {
      Object.assign(this, metadata);
    }
    async close() {}
  }
  window.nativeSide = { emit, listens: (name) => listeners.has(name) };
  window.__TAURI__ = {
    core: { invoke, Channel: class {} },
    app: {
      getIdentifier: async () => identifier,
      getVersion: async () => version,
    },
    updater: { Update },
    event: {
      listen: async (name, callback) => {
        listeners.set(name, [...(listeners.get(name) ?? []), callback]);
        return () => {};
      },
      emit: async (name, payload) => emit(name, payload),
    },
    window: { getCurrentWindow: () => native, cursorPosition: async () => ({ x: -1, y: -1 }) },
    webview: { getCurrentWebview: () => native },
  };
}

/**
 * Opens a page of the app. `answers` maps a native command to a function of its
 * arguments; `settings` and `storage` hold what the PC already saved. `identifier`
 * tells the installed, portable and Microsoft Store versions apart.
 */
export async function openApp(browser, frontend, locale, options) {
  const { url, size, scale = 2, answers = {}, settings = {}, storage = {} } = options;
  const { version, identifier = "com.meowcal.sub" } = options;
  const saved = {
    ...structuredClone(frontend.defaultSettings),
    uiLanguage: "system",
    // `config.rs` owns the first pair; the frontend's own default is another one.
    sourceLanguage: "en-US",
    targetLanguage: "zh-CN",
    ...settings,
  };
  const replies = { ...defaultAnswers(frontend, locale, saved), ...answers };
  const context = await browser.newContext({
    viewport: size,
    deviceScaleFactor: scale,
    locale: locale === "zh-CN" ? "zh-CN" : "en-US",
    reducedMotion: "reduce",
    colorScheme: "dark",
  });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.exposeFunction("answerNativeCommand", async (command, args) => {
    if (!Object.hasOwn(replies, command)) {
      errors.push(`No answer for the native command ${command}.`);
      return { error: `Unexpected command: ${command}` };
    }
    try {
      return { value: (await replies[command](args)) ?? null };
    } catch (error) {
      return { error: error instanceof Error ? error.message : error };
    }
  });
  await page.addInitScript(installNativeSide, { version, identifier, storage });
  await page.goto(new URL(url, frontend.origin).href);
  await page.evaluate(() => globalThis.document.fonts.ready);

  const say = (key, parameters = {}) =>
    (frontend.messages[key]?.[locale === "zh-CN" ? "zh-CN" : "en"] ?? key).replace(
      /\{(\w+)\}/g,
      (match, name) => String(parameters[name] ?? match),
    );
  return {
    page,
    /** A text of the app in the language of this run. */
    say,
    emit: (name, payload) =>
      page.evaluate(([event, data]) => window.nativeSide.emit(event, data), [name, payload]),
    /** Sends a message on the channel that the app passed to its last long command. */
    send: (message) => page.evaluate((data) => window.nativeSide.channel(data), message),
    listens: (name) => page.waitForFunction((event) => window.nativeSide.listens(event), name),
    press: (key) => page.getByRole("button", { name: say(key), exact: true }).click(),
    sees: (key, parameters) =>
      page.getByText(say(key, parameters), { exact: true }).first().waitFor(),
    async picture(settings = {}) {
      await page.evaluate(() => globalThis.document.fonts.ready);
      await page.evaluate(
        () =>
          new Promise((done) =>
            window.requestAnimationFrame(() => window.requestAnimationFrame(done)),
          ),
      );
      const png = await page.screenshot({ animations: "disabled", ...settings });
      if (errors.length) throw new Error(errors.join("\n"));
      return png;
    },
    close: () => context.close(),
  };
}
