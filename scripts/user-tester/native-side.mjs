// Stands in for Windows, Core and the translation engine. It answers the app's
// native commands and moves only when the user waits, so the same actions always
// lead to the same screen. STAND_INS lists what a reader of a report must know.

import { SCREEN, SUBTITLE } from "./scenarios.mjs";

export const STAND_INS = {
  settings: "First-run settings are read from src-tauri/src/config.rs and config_store.rs.",
  download:
    "The model download and the speed test after it are a script: about one sixth for each wait. Nothing is downloaded.",
  speed: "The engine is still warm from Setup, so a session starts at once.",
  reading:
    "An area that covers the subtitle is always read correctly. An area that misses it reads nothing. Korean needs Korean as the original language and its reader.",
  wrongLanguage:
    "Japanese, Chinese and English are read whatever the original language is. The real result of a wrong choice was not measured.",
  translation: "Each film has fixed lines and fixed translations.",
  video: "The film is already open and playing when the app starts. Its controls do nothing.",
  windows:
    "One screen of 1280 × 720 points with a taskbar button. Windows can be moved and maximized, but not resized or snapped.",
  links: "A link to a website does nothing.",
  motion: "Animations are off, as with the Windows setting for reduced motion.",
  notHere:
    "The website, SmartScreen, the installer, real capture, real reading, real translation, sound, the tray and a second screen are not here.",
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

const MONITOR = { deviceId: "display-1", bounds: { x: 0, y: 0, ...SCREEN }, scaleFactor: 1 };

/** Whether an area holds the whole line, give or take its edges. */
export function covers(area, line = SUBTITLE) {
  return (
    area.x <= line.x + 20 &&
    area.y <= line.y + 6 &&
    area.x + area.width >= line.x + line.width - 20 &&
    area.y + area.height >= line.y + line.height - 6
  );
}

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
    this.installed = false;
    this.asked = false;
    this.job = null;
    this.saved = 0;
    this.selection = null;
    this.region = null;
    this.session = null;
    this.sessions = 0;
    this.captures = 0;
    this.line = 0;
    this.linesSeen = 0;
    this.unanswered = [];
  }

  /** The original subtitle that is on the film now, or an empty string. */
  subtitle() {
    return this.pc.film.lines[this.line]?.original ?? "";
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
      session: this.session && [this.session.running, this.session.areas],
      line: this.line,
      goal: this.linesSeen > 0,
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
    else if (this.session?.running) await this.nextLine();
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
      lastAreas: Boolean(this.region),
      captureBorder: false,
    };
  }
  on_usage_status({ prompt }) {
    const ask = prompt && !this.asked;
    this.asked ||= prompt;
    return { available: true, enabled: this.usage === true, ask };
  }
  on_usage_choose({ enabled }) {
    this.usage = enabled;
  }
  status() {
    if (!this.installed) return { phase: "notInstalled" };
    return { phase: "ready", serviceRunning: true };
  }
  on_get_engine_status() {
    return this.status();
  }
  on_refresh_engine_status() {
    return this.status();
  }

  // Setup

  on_open_engine_wizard() {
    return this.desk.show("wizard");
  }
  on_show_main_after_setup() {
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

  // A session

  async on_prepare_translation({ requestId, areas }) {
    const found = areas === "find";
    this.session = {
      requestId,
      running: false,
      autoFind: this.settings.findSubtitles,
      areas: found || !this.region ? [] : [{ ...this.region, id: 1, plate: 1, origin: "drawn" }],
    };
    await this.desk.show("overlay");
    await this.desk.emit("overlay-visibility", true);
    await this.desk.emit("overlay-preparing", { requestId });
  }
  on_make_engine_ready() {
    return this.run("warm", [[]], () => {}).then(() => this.status());
  }
  on_cancel_translation_preparation({ requestId }) {
    if (this.session?.requestId !== requestId || this.session.running) return false;
    this.job = null;
    return this.endSession().then(async () => {
      await this.desk.emit("translation-preparation-cancelled", { requestId });
      return true;
    });
  }
  async on_start_translation({ requestId }) {
    this.sessions += 1;
    this.session.running = true;
    const { sourceLanguage, targetLanguage } = this.settings;
    await this.desk.emit("overlay-session-started", {
      requestId,
      sessionId: this.sessions,
      ocrEngine: "ppOcrV6",
      sourceLanguage,
      targetLanguage,
    });
    this.line = 0;
    // The first line follows after the island has shown the language pair.
    this.desk.later(() => this.read());
  }
  async nextLine() {
    this.line = (this.line + 1) % this.pc.film.lines.length;
    await this.read();
  }
  /** Whether the session can read the film's subtitle now, and where. */
  readableArea() {
    const { film } = this.pc;
    if (film.language === "ko") {
      const reader = this.catalog
        .find(({ tag }) => tag === "ko")
        .readers.some(({ kind, installed }) => kind === "pack" && installed);
      if (!this.settings.sourceLanguage.startsWith("ko") || !reader) return undefined;
    }
    return this.session.areas.find((area) => covers(area));
  }
  async read() {
    if (!this.session?.running) return;
    const at = { sessionId: this.sessions, captureId: (this.captures += 1) };
    const { autoFind } = this.session;
    if (autoFind && !this.session.areas.length && this.subtitle()) {
      const found = {
        x: SUBTITLE.x - 20,
        y: SUBTITLE.y - 6,
        width: SUBTITLE.width + 40,
        height: SUBTITLE.height + 12,
      };
      this.session.areas = [{ ...found, id: 1, plate: 1, origin: "found" }];
      await this.desk.emit("capture-areas-changed", this.areas());
    }
    const area = this.subtitle() ? this.readableArea() : undefined;
    const line = {
      ...at,
      areaId: 1,
      updateId: at.captureId,
      timestamp: 0,
      warnings: [],
      original: "",
      translated: "",
      displayState: "noSubtitleText",
      totalMs: 640,
    };
    if (area) {
      const spoken = this.pc.film.lines[this.line];
      const target = this.settings.targetLanguage;
      line.original = spoken.original;
      line.translated = spoken[target] ?? spoken.original;
      line.displayState = "translated";
      line.acceleration = "gpu";
      if (target === this.pc.locale) this.linesSeen += 1;
    }
    await this.desk.emit("translation-update", line);
    await this.desk.emit("subtitle-activity", { ...at, state: area ? "active" : "waiting" });
  }
  areas() {
    return {
      revision: this.captures + 1,
      autoFind: this.session?.autoFind ?? false,
      areas: this.session?.areas ?? [],
      pins: [],
    };
  }
  on_get_capture_areas() {
    return this.areas();
  }
  on_edit_capture_areas({ edit }) {
    const { areas } = this.session;
    if (edit.kind === "remove") this.session.areas = areas.filter(({ id }) => id !== edit.id);
    else if (edit.kind === "adjust")
      Object.assign(areas.find(({ id }) => id === edit.id) ?? {}, edit.region);
    else if (edit.kind === "add")
      areas.push({
        ...edit.region,
        id: areas.length + 1,
        plate: areas.length + 1,
        origin: "drawn",
      });
    else if (edit.kind === "autoFind") this.session.autoFind = edit.on;
    else if (edit.kind !== "pin" && edit.kind !== "unpin") throw "AREA_EDIT_UNAVAILABLE";
    this.captures += 1;
    return this.areas();
  }
  async on_change_translation_languages({ sourceLanguage, targetLanguage }) {
    Object.assign(this.settings, { sourceLanguage, targetLanguage });
    this.sessions += 1;
    const session = {
      sessionId: this.sessions,
      ocrEngine: "ppOcrV6",
      sourceLanguage,
      targetLanguage,
    };
    await this.desk.emit("session-languages-changed", session);
    return session;
  }
  async endSession() {
    this.session = null;
    await this.desk.emit("overlay-visibility", false);
    await this.desk.hide("overlay");
  }
  on_stop_translation() {
    this.job = null;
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
    return { monitor: MONITOR, hasSavedArea: Boolean(this.region) };
  }
  on_set_overlay_click_through({ ignore }) {
    this.desk.clickThrough = ignore;
  }
}

/** Commands whose answer never changes on this PC. */
export const FIXED_ANSWERS = {
  get_translation_shortcuts: {
    config: { enabled: true, selectArea: "Ctrl+Alt+R", startSaved: "Ctrl+Alt+T" },
    active: true,
    error: null,
  },
  is_translation_running: false,
  installed_from_msi: false,
  automatic_profile: null,
  usage_preview: null,
  get_recognition_packs: { packs: [], installing: null },
  get_active_reader: null,
  set_overlay_surfaces: null,
  feedback_overlay_received: null,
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
