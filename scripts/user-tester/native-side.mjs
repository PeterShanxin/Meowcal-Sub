// Stands in for Windows, Core and the translation engine. It answers the app's
// native commands and moves only when the user waits, so the same actions always
// lead to the same screen. STAND_INS lists what a reader of a report must know.

import { isDeepStrictEqual } from "node:util";
import { SubtitleAreas } from "./areas.mjs";
import { covers, films, lineBox, SCREEN, WAIT_SECONDS } from "./scenarios.mjs";

export const STAND_INS = {
  settings:
    "First-run settings are read from src-tauri/src/config.rs and config_store.rs. An evening starts with what setup and one session would have saved.",
  download:
    "The model download and the speed test after it are a script: about one sixth for each wait. Nothing is downloaded.",
  speed:
    "After Setup the engine is warm, so a session starts at once. In an evening the first start loads the model for one wait, and the model then stays in memory. The app releases it five minutes after a session.",
  reading:
    "An area that covers the subtitle is always read correctly. An area that misses it, or cuts it, reads nothing. Korean needs Korean as the original language and its reader.",
  wrongLanguage:
    "Japanese, Chinese and English are read whatever the original language is. The real result of a wrong choice was not measured.",
  translation:
    "Each film has fixed lines and fixed translations into Chinese and English. Another language shows the original line.",
  finding:
    "Automatic finding always finds the subtitle, at once and in the right size. It never opens an area on other text.",
  video:
    "The film is already open and playing when the app starts. Its controls do nothing. It goes on by one line for each wait and stands still in between, and it starts again at its first line when a session starts.",
  evening:
    "The two films of an evening are a few lines long and repeat them. The first film ends when one of its lines was translated and its last line is over. The next film then opens in a smaller window at another place.",
  time: "A question that the app asks after a minute or more without subtitles comes after two or three waits.",
  windows:
    "One screen of 1280 × 720 points with a taskbar button. Windows can be moved and maximized, but not resized or snapped. The film stays behind the app's windows. Alt+Tab hides them behind the film or brings them back. Keys with the Windows key do nothing.",
  tray: "In an evening the tray icon is in the taskbar, and a click opens the window. Windows 11 first puts a new icon behind an arrow. A right click and the menu of the icon are not here, and a first run shows no tray icon.",
  secondCopy:
    "After × the app runs on in the tray, and its taskbar button brings the same window back. The real app starts a second copy then: a second window and tray icon, without the shortcuts.",
  pointer:
    "The shape of the mouse pointer is not shown. In the app it tells whether a drag on the outline of an area moves or resizes it.",
  links: "A link to a website does nothing.",
  motion:
    "Animations are off, as with the Windows setting for reduced motion. The app then also leaves out the goodbye of the island.",
  notHere:
    "The website, SmartScreen, the installer, real capture, real reading, real translation, sound and a second screen are not here.",
};

const MODEL_BYTES = 1_133_080_512;
const modelLine = (percent) =>
  `Model: ${percent}% (ETA: ${Math.max(1, Math.round((100 - percent) * 2))}s) [bytes:${Math.round((MODEL_BYTES * percent) / 100)}]`;
const ENGINE_LINES = [
  "Checking Windows, memory, and storage...",
  "Preparing the bundled translation runtime...",
  "Translation runtime verified.",
  "Downloading Tencent HY-MT (about 1.1 GB)...",
];
const MODEL_STEPS = [
  [modelLine(4)],
  [modelLine(21)],
  [modelLine(39)],
  [modelLine(58)],
  [modelLine(77)],
  [modelLine(96), "Verifying the HY-MT model..."],
  [
    "Warming up and checking a sample translation...",
    "Local Translation Engine verified.",
    "Checking Automatic translation performance...",
    "Automatic trial: 1/2",
  ],
];
const NETWORK_ERROR =
  "CORE_ENGINE_DOWNLOAD_REQUEST: ENGINE_DOWNLOAD_REQUEST: Model from www.modelscope.cn: connection failed";

const SHORTCUTS = {
  config: { enabled: true, selectArea: "Ctrl+Alt+R", startSaved: "Ctrl+Alt+T" },
  selectActive: true,
  savedActive: true,
  selectError: null,
  savedError: null,
  error: null,
};
/** An area that is new or was moved shows its line after about a second. */
const READ_AGAIN_MS = 900;

const MONITOR = { deviceId: "display-1", bounds: { x: 0, y: 0, ...SCREEN }, scaleFactor: 1 };

export class NativeSide {
  /**
   * `pc` describes the computer and the film. `desk` shows and hides windows
   * and broadcasts events; see desktop.mjs.
   */
  constructor({ frontend, settings, pc, desk }) {
    this.frontend = frontend;
    this.settings = settings;
    this.pc = pc;
    this.desk = desk;
    this.catalog = structuredClone(frontend.catalog);
    const { lastNight } = pc;
    this.installed = Boolean(lastNight);
    this.warm = lastNight?.warm ?? true;
    /** The app asks about usage statistics once, whatever the answer was. */
    this.asked = Boolean(lastNight);
    this.shortcuts = structuredClone(SHORTCUTS);
    this.homeShown = false;
    this.job = null;
    this.saved = 0;
    this.selection = null;
    /** The box that was last confirmed in the selector, and what the last session left. */
    this.region = lastNight?.area ?? null;
    this.lastAreas = null;
    this.areas = new SubtitleAreas();
    this.session = null;
    this.sessions = 0;
    this.captures = 0;
    this.films = films(pc);
    this.film = 0;
    this.line = 0;
    /** How many lines of each film were translated. */
    this.seen = this.films.map(() => 0);
    this.unanswered = [];
  }

  /** The original subtitle that is on the film now, or an empty string. */
  subtitle() {
    return this.films[this.film].lines[this.line].original;
  }
  /** Where the lines of the film are now. */
  place() {
    return lineBox(this.films[this.film]);
  }

  /** What the picture cannot tell apart, for the identity of a screen. */
  summary() {
    const { sourceLanguage, targetLanguage, findSubtitles } = this.settings;
    return {
      pair: [sourceLanguage, targetLanguage, findSubtitles],
      installed: this.installed,
      job: this.job && [this.job.kind, this.job.at],
      saved: this.saved,
      region: this.region,
      session: this.session && [this.session.running, this.areas.list],
      line: this.line,
      // Left out while they are as on a new PC, because that is every first run.
      film: this.film || undefined,
      seen: this.films.length > 1 ? this.seen.map(Boolean) : undefined,
      cold: !this.warm || undefined,
      pins: this.session && this.areas.pins.length ? this.areas.pins : undefined,
      quiet: this.session ? this.areas.hidden() : undefined,
      lastAreas: this.lastAreas && !this.leftAsDrawn() ? this.lastAreas : undefined,
      shortcuts: isDeepStrictEqual(this.shortcuts, SHORTCUTS) ? undefined : this.shortcuts,
    };
  }

  async answer(command, args) {
    const handler = this[`on_${command}`];
    if (handler) return handler.call(this, args);
    if (command in this.pc.answers) return this.pc.answers[command];
    this.unanswered.push(command);
    throw `Unexpected command: ${command}`;
  }

  /** The user waited. Long work moves one step and the film moves one line. */
  async wait() {
    if (this.job) await this.job.step();
    else if (this.session?.running || this.filmGoesOn()) await this.nextLine();
  }
  /** An evening does not stand still because the app does. */
  filmGoesOn() {
    return !this.job && this.films.length > 1;
  }
  /** Asks what came up during the wait. The app takes a question back after 12 seconds. */
  async afterWait() {
    const { question } = this;
    this.question = null;
    if (question && this.session?.running)
      await this.desk.emit("capture-area-suggestion", question);
  }

  // Settings and facts about the PC

  on_get_settings() {
    return this.settings;
  }
  on_save_settings({ settings, overlayEdit }) {
    if (settings) Object.assign(this.settings, settings);
    if (overlayEdit)
      Object.assign(this.settings.overlay, { [overlayEdit.kind]: overlayEdit.value });
  }
  on_set_ui_language({ language }) {
    this.settings.uiLanguage = language;
  }
  on_get_system_ui_language() {
    return this.pc.locale;
  }
  on_get_subtitle_languages() {
    return this.catalog;
  }
  on_get_ocr_languages() {
    return this.pc.locale === "zh-CN" ? ["zh-Hans-CN", "en-US"] : ["en-US"];
  }
  on_get_display_context() {
    return {
      multipleDisplays: this.pc.displays > 1,
      region: this.region,
      lastAreas: Boolean(this.savedAreas()),
      captureBorder: false,
    };
  }
  on_usage_status({ prompt }) {
    const ask = prompt && !this.asked;
    return {
      available: true,
      enabled: this.usage === true,
      ask,
      installation_consent: this.usage === true,
    };
  }
  on_usage_notice_shown() {
    if (!this.asked && this.usage !== false) this.usage = true;
    this.asked = true;
    return this.usage === true;
  }
  on_usage_choose({ enabled }) {
    this.usage = enabled;
    this.asked = true;
  }
  status() {
    if (!this.installed) return { phase: "notInstalled" };
    return { phase: this.warm ? "ready" : "notRunning", serviceRunning: this.warm };
  }
  on_get_engine_status() {
    return this.status();
  }
  on_refresh_engine_status() {
    return this.status();
  }

  on_get_translation_shortcuts() {
    return this.shortcuts;
  }
  on_set_translation_shortcuts({ config }) {
    if (config.selectArea === config.startSaved) throw "DUPLICATE_SHORTCUT";
    this.shortcuts = {
      ...SHORTCUTS,
      config,
      selectActive: config.enabled,
      savedActive: config.enabled,
    };
    return this.shortcuts;
  }
  /** What a key means to the app wherever the keyboard is, or undefined. */
  shortcut(key) {
    const { selectActive, savedActive, config } = this.shortcuts;
    const pressed = key.toLowerCase().replace("control+", "ctrl+");
    if (!this.homeShown) return undefined;
    if (selectActive && pressed === config.selectArea.toLowerCase()) return "select";
    return savedActive && pressed === config.startSaved.toLowerCase() ? "continue" : undefined;
  }

  // Setup

  on_open_engine_wizard() {
    return this.desk.show("wizard");
  }
  on_show_main_after_setup() {
    this.homeShown = true;
    return this.desk.show("main");
  }
  on_quit_initial_setup() {
    return this.desk.quit();
  }
  async on_close_engine_wizard({ modelDownloaded, selectedModel }) {
    await this.desk.hide("wizard");
    await this.desk.emit("engine-wizard-closed", { modelDownloaded, selectedModel });
  }
  on_wizard_existing_engine() {
    return false;
  }
  on_wizard_downloads() {
    return {
      modelBytes: MODEL_BYTES,
      runtimeBundled: true,
      runtimeBytes: null,
      verified: this.installed,
      accelerationBytes: null,
    };
  }
  on_wizard_install_engine() {
    const steps = MODEL_STEPS.slice(this.saved);
    if (this.pc.downloadFails && !this.failed) steps.splice(2, Infinity, NETWORK_ERROR);
    return this.run("install", [ENGINE_LINES, ...steps], async (step) => {
      if (step === NETWORK_ERROR) {
        this.failed = true;
        throw step;
      }
      for (const line of step) await this.desk.emit("wizard-output", { line });
      if (step !== ENGINE_LINES) this.saved += 1;
    }).then(() => {
      this.installed = true;
      this.settings.translation.localEngine.model = "hy-mt";
    });
  }
  on_wizard_start_service() {
    return this.run("start", [[]], () => {});
  }
  on_wizard_test_translation({ sourceText, targetLanguage }) {
    const { sampleTranslations: samples } = this.frontend;
    const source = Object.values(samples).find((lines) => lines.includes(sourceText));
    return {
      translatedText: samples[targetLanguage]?.[source?.indexOf(sourceText) ?? 0] ?? sourceText,
      latencyMs: 412,
    };
  }
  async on_install_recognition_pack({ id }) {
    await this.desk.emit("recognition-pack", { id, state: "started" });
    await this.run("reader", [40, 100], (percent) =>
      this.desk.emit("recognition-pack", {
        id,
        state: "progress",
        line: `Recognition pack: ${percent}% (ETA: ${percent < 100 ? 12 : 1}s)`,
      }),
    );
    for (const { readers } of this.catalog)
      for (const reader of readers) if (reader.id === id) reader.installed = true;
    await this.desk.emit("recognition-pack", { id, state: "finished" });
  }

  /** Runs `steps` one per wait, the first at once. Resolves after the last. */
  run(kind, steps, apply) {
    return new Promise((resolve, reject) => {
      const job = { kind, at: 0 };
      const next = async () => {
        if (this.job !== job) return;
        try {
          if (job.at < steps.length) {
            await apply(steps[job.at]);
            job.at += 1;
            return;
          }
          resolve(null);
        } catch (error) {
          reject(error);
        }
        this.job = null;
      };
      let last = Promise.resolve();
      job.step = () => (last = last.then(next));
      this.job = job;
      void job.step();
    });
  }

  // The subtitle area

  async on_request_area_selection({ requestId, startTranslation }) {
    if (this.session?.running) throw "Stop translation before selecting another area.";
    if (this.selection) throw "An area selection is already open";
    this.selection = { requestId, startTranslation };
    const chosen = new Promise((resolve) => (this.selection.resolve = resolve));
    await this.desk.openSelector();
    return chosen;
  }
  on_get_area_selection_request() {
    if (!this.selection) return null;
    const { requestId, startTranslation } = this.selection;
    return { requestId, startTranslation };
  }
  async on_get_selector_snapshot() {
    return { imageUrl: this.desk.snapshot, selectionId: 1, width: 1280, height: 720 };
  }
  async on_complete_area_selection({ requestId, region, startTranslation }) {
    const { resolve, startTranslation: starts } = this.selection;
    this.selection = null;
    if (region) this.region = region;
    await this.desk.hide("selector");
    resolve({
      requestId,
      region: region ?? null,
      startTranslation: Boolean(region && starts && startTranslation),
    });
  }
  on_get_capture_region() {
    return this.region;
  }

  /** The areas of the last session, or the box from the selector before there was one. */
  savedAreas() {
    return this.lastAreas ?? (this.region && { areas: [{ ...this.region, plate: 1 }], pins: [] });
  }
  /** Whether the last session left only the box from the selector. */
  leftAsDrawn() {
    return isDeepStrictEqual(this.lastAreas, {
      areas: [{ ...this.region, plate: 1 }],
      pins: [],
    });
  }
  /** Keeps the session's areas for the next one. A session without an area changes nothing. */
  async remember() {
    const next = this.areas.toSave();
    if (!next || isDeepStrictEqual(next, this.lastAreas)) return;
    this.lastAreas = next;
    await this.desk.emit("display-context-changed", null);
  }

  // A session

  async on_prepare_translation({ requestId, areas }) {
    if (this.session?.running) throw "Translation is already running";
    const { findSubtitles, autoAreaLimit } = this.settings;
    const from = areas ?? (findSubtitles ? "find" : "drawn");
    let saved = null;
    if (from === "last") saved = this.savedAreas();
    else if (from === "drawn" && this.region)
      saved = { areas: [{ ...this.region, plate: 1 }], pins: [] };
    if (from !== "find" && !saved)
      throw "Select a subtitle area on the screen containing the app window.";
    this.areas.begin(saved ?? {}, {
      autoFind: from === "find" || findSubtitles,
      limit: autoAreaLimit,
    });
    this.session = { requestId, running: false };
    await this.desk.show("overlay");
    await this.desk.emit("overlay-visibility", true);
    await this.desk.emit("overlay-preparing", { requestId });
  }
  async on_make_engine_ready() {
    await this.run("warm", [[]], () => {});
    this.warm = true;
    return this.status();
  }
  /** The model goes on loading, and a later start uses it. */
  async on_cancel_translation_preparation({ requestId }) {
    if (this.session?.requestId !== requestId || this.session.running) return false;
    await this.endSession();
    await this.desk.emit("translation-preparation-cancelled", { requestId });
    return true;
  }
  async on_start_translation({ requestId }) {
    if (this.session?.requestId !== requestId) throw { code: "PREPARATION_CANCELLED" };
    this.sessions += 1;
    this.session.running = true;
    await this.desk.emit("overlay-session-started", this.sessionInfo());
    this.line = 0;
    // The first line follows after the island has shown the language pair.
    this.desk.later(async () => {
      await this.read();
      if (this.session?.running) await this.remember();
    });
  }
  sessionInfo() {
    const { sourceLanguage, targetLanguage } = this.settings;
    const { requestId } = this.session;
    return {
      ...{ requestId, sessionId: this.sessions, ocrEngine: "ppOcrV6" },
      ...{ sourceLanguage, targetLanguage },
    };
  }

  async nextLine() {
    if (this.session?.running) {
      const { went, question } = this.areas.pass(WAIT_SECONDS, this.reading());
      this.question = question ?? this.movedPlace();
      if (went) await this.publish();
    }
    this.line += 1;
    if (this.line === this.films[this.film].lines.length) {
      if (this.seen[this.film] && this.film + 1 < this.films.length) this.film += 1;
      this.line = 0;
    }
    await this.read();
  }
  /** The area that the app puts around the lines of the film. */
  around() {
    const { x, y, width, height } = this.place();
    return { x: x - 20, y: y - 6, width: width + 40, height: height + 12 };
  }
  movedPlace() {
    const wanted = this.settings.suggestNewPlace && this.subtitle() && this.canReadFilm();
    return wanted ? this.areas.moved(this.around()) : null;
  }
  /** The areas that can read the film's subtitle now, by id. */
  reading() {
    if (!this.subtitle() || !this.canReadFilm()) return [];
    return this.areas.list.filter((area) => covers(area, this.place())).map(({ id }) => id);
  }
  canReadFilm() {
    if (this.films[this.film].language !== "ko") return true;
    return this.settings.sourceLanguage.startsWith("ko") && this.canRead("ko");
  }
  /** Whether a reader for this language is on the PC. */
  canRead(language) {
    const entry = this.catalog.find(
      ({ tag, aliases }) => tag === language || aliases?.includes(language),
    );
    const windows = this.on_get_ocr_languages();
    return !entry || entry.readers.some((reader) => canUse(reader, windows));
  }
  async read() {
    if (!this.session?.running) return;
    if (this.subtitle() && this.canReadFilm() && this.areas.find(this.around()))
      await this.publish();
    const reading = this.reading();
    for (const area of this.areas.list) {
      const read = reading.includes(area.id);
      if (read) this.areas.heard(area);
      await this.desk.emit("translation-update", this.update(area.id, read));
    }
    await this.desk.emit("subtitle-activity", {
      sessionId: this.sessions,
      captureId: (this.captures += 1),
      state: reading.length ? "active" : "waiting",
    });
  }
  /** What the overlay hears about one area. */
  update(areaId, read) {
    this.captures += 1;
    const line = {
      ...{ sessionId: this.sessions, captureId: this.captures, updateId: this.captures },
      ...{ areaId, timestamp: 0, warnings: [], totalMs: 640 },
    };
    if (!read) return { ...line, original: "", translated: "", displayState: "noSubtitleText" };
    const spoken = this.films[this.film].lines[this.line];
    const target = this.settings.targetLanguage;
    if (target === this.pc.locale) this.seen[this.film] += 1;
    return {
      ...line,
      original: spoken.original,
      translated: spoken[target] ?? spoken.original,
      displayState: "translated",
      acceleration: "gpu",
    };
  }

  publish() {
    return this.desk.emit("capture-areas-changed", this.areas.snapshot());
  }
  on_get_capture_areas() {
    return this.areas.snapshot();
  }
  async on_edit_capture_areas({ edit }) {
    if (!this.session) throw "AREA_EDIT_UNAVAILABLE";
    const suggestion = this.areas.edit(edit);
    await this.publish();
    if (suggestion) await this.desk.emit("capture-area-suggestion", suggestion);
    this.desk.later(async () => {
      if (["add", "adjust", "redraw"].includes(edit.kind)) await this.read();
      if (this.session?.running) await this.remember();
    }, READ_AGAIN_MS);
    return this.areas.snapshot();
  }
  async on_change_translation_languages({ sourceLanguage, targetLanguage }) {
    if (!this.session?.running) throw { code: "SESSION_CHANGED" };
    const before = [this.settings.sourceLanguage, this.settings.targetLanguage];
    if (isDeepStrictEqual(before, [sourceLanguage, targetLanguage])) return this.sessionInfo();
    if (!this.canRead(sourceLanguage)) throw { code: "OCR_UNAVAILABLE", detail: "packMissing" };
    Object.assign(this.settings, { sourceLanguage, targetLanguage });
    this.sessions += 1;
    await this.desk.emit("session-languages-changed", this.sessionInfo());
    this.desk.later(() => this.read(), READ_AGAIN_MS);
    return this.sessionInfo();
  }
  on_is_translation_running() {
    return Boolean(this.session?.running);
  }
  async endSession() {
    const running = this.session?.running;
    await this.desk.emit("overlay-visibility", false);
    await this.desk.hide("overlay");
    this.session = null;
    if (running) await this.remember();
  }
  on_stop_translation() {
    return this.endSession();
  }
  async on_exit_translation({ returnHome }) {
    await this.endSession();
    await this.desk.emit("translation-exited", { returnHome });
    if (returnHome) await this.desk.show("main");
  }
  on_dismiss_preparation_failure() {
    return this.endSession();
  }
  on_get_subtitle_plate() {
    return { monitor: MONITOR, captureExcluded: true };
  }
  on_get_translation_shortcut_target() {
    return { monitor: MONITOR, hasSavedArea: Boolean(this.savedAreas()) };
  }
  on_set_overlay_click_through({ ignore }) {
    this.desk.clickThrough = ignore;
  }
}

function canUse({ kind, installed, tag }, windowsLanguages) {
  if (kind === "pack") return installed;
  return kind === "embedded" || windowsLanguages.includes(tag);
}

/** Commands whose answer never changes on this PC. */
export const FIXED_ANSWERS = {
  installed_from_msi: false,
  automatic_profile: null,
  usage_preview: null,
  get_recognition_packs: { packs: [], installing: null },
  get_active_reader: null,
  set_overlay_surfaces: null,
  feedback_overlay_received: null,
  feedback_release: null,
  feedback_withdraw: null,
  feedback_pending: [],
  feedback_history_list: [],
  feedback_preview: {
    snapshotId: "1",
    receiverOrigin: "https://feedback.example",
    version: "0",
    windows: "Windows 11",
    stages: [],
    materials: [],
  },
  record_automatic_update_check: null,
  record_update_check: null,
  check_mirror_update: null,
};
