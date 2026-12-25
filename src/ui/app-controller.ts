import { listenForRepairedPacks } from "./recognition-packs";
import { AutomaticProfile } from "./automatic-profile";
import { failedStart, visibleSnapshot, TranslationPreparation } from "./translation-preparation";
import { errorMessage } from "./error-copy";
import { acceptSavedUiLanguage, previewUiLanguage, type UiLanguage } from "../i18n";
import type {
  AppScreen,
  AppSettings,
  AreaSelectionOutcome,
  CaptureRegion,
  NamesPatch,
  PreferenceKey,
  UiSnapshot,
  StartAreas,
} from "./contracts";
import {
  applyRecognition,
  describeInstall,
  installRecognitionLanguage,
  installFromHome,
  forSettings,
  type RecognitionChoice,
} from "./recognition";
import { runSampleTest } from "./sample-translations";
import { applyLanguageSelection, type LanguageChange } from "./languages";
import { backendUnavailablePhase } from "./home-state";
import { ShortcutController, type ShortcutMonitor as Monitor } from "./shortcut-controller";
import { initialSnapshot, mergeSettings, recognitionPresets } from "./settings-defaults";
import { UpdateController } from "./update-controller";
import { SettingsWriter, type HomeOverlayPatch } from "./settings-writer";
import { refreshLanguageCatalog, settingsAfterRefresh } from "./settings-feedback";
import { EngineStatusController } from "./engine-status-controller";
import { SessionStatusController } from "./session-status-controller";
import { DisplayController } from "./display-controller";
import { InitialSetup } from "./initial-setup";
import { ListenerGroup } from "./listener-group";
const NOTICE_DURATION_MS = 4000;

export class AppController {
  private listeners = new ListenerGroup();
  private selectionRequest: string | null = null;
  private refreshRevision = 0;
  private overlaySaveId: number | null = null;
  private noticeTimer: number | null = null;
  private initialSetup = new InitialSetup(this.listeners);
  private disposed = false;
  private snapshot = initialSnapshot();
  private engines = new EngineStatusController((patch) => this.publish(patch));
  private preparation = new TranslationPreparation(this, this.engines);
  private sessionStatus = new SessionStatusController(
    this.listeners,
    (patch) => this.publish(patch),
    () => this.snapshot,
    () => this.preparation.detach(),
  );
  private displays = new DisplayController(this.listeners, (patch) => this.publish(patch));
  readonly automatic = new AutomaticProfile(this);
  readonly shortcuts = new ShortcutController(this);
  private updates = new UpdateController((patch) => this.publish(patch));
  private settingsWriter = new SettingsWriter((save) => this.publish({ settingsSave: save }));

  constructor(
    private readonly subscriber: (snapshot: UiSnapshot) => void,
    private readonly clock: () => number = () => Date.now(),
    private readonly onRepairRequest: () => void = () => {},
    private readonly onStartRecovery: () => void = () => {},
  ) {}
  current(): UiSnapshot {
    return visibleSnapshot(this.snapshot);
  }
  publish(patch: Partial<UiSnapshot>): void {
    if (this.disposed) return;
    this.snapshot = { ...this.snapshot, ...patch };
    if (patch.notice && this.snapshot.busy === "idle") this.expireNotice(patch.notice);
    this.subscriber(this.current());
  }
  private expireNotice(notice: string): void {
    if (this.noticeTimer !== null) window.clearTimeout(this.noticeTimer);
    this.noticeTimer = window.setTimeout(() => {
      this.noticeTimer = null;
      if (this.snapshot.notice === notice) this.publish({ notice: null });
    }, NOTICE_DURATION_MS);
  }
  dismissMessage(): void {
    const failure = this.snapshot.error ? undefined : this.snapshot.startFailure;
    if (failure?.requestId)
      void window.TauriBridge.invoke("dismiss_preparation_failure", {
        requestId: failure.requestId,
      }).catch(console.warn);
    this.publish({ error: null, notice: null, ...(failure && { startFailure: undefined }) });
  }
  async initialize(): Promise<void> {
    this.publish({ busy: "loading", error: null });
    const browserMode = window.TauriBridge.isBrowserMode();
    const packs = this.safeInvoke<string[]>("get_ocr_languages", []);
    const pair = await this.sessionStatus.listenPair(this.settingsWriter.discardPairEdit);
    if (!this.listeners.add(pair.unlisten)) return;
    const [settings, languages, engine, region, running] = await Promise.all([
      this.safeInvoke<Partial<AppSettings> | null>("get_settings", null),
      packs,
      this.engines.read("get_engine_status", {
        phase: browserMode ? backendUnavailablePhase : "unknown",
      }),
      this.safeInvoke<CaptureRegion | null>("get_capture_region", null),
      browserMode ? false : this.safeInvoke<boolean>("is_translation_running", false),
    ]);
    const merged = mergeSettings(settings);
    if (this.disposed) return;
    this.publish({
      settingsRead: settings === null ? "error" : "ready",
      ocrLanguages: new Set(languages),
      region: browserMode ? (region ?? merged.lastCaptureRegion ?? null) : region,
      running,
      busy: "idle",
      ...(await this.updates.initialState()),
      ...(await this.displays.read()),
      settings: { ...merged, ...pair.latest() },
    });
    if (this.disposed) return;
    void refreshLanguageCatalog(this);
    this.hideDiagnosticsOutsideDeveloperMode();
    if (!(await this.setupEvents()) || this.disposed) return;
    if (!browserMode) {
      const error = await this.initialSetup
        .start(engine, merged.translation.localEngine.model)
        .catch(errorMessage);
      if (error) this.publish({ error });
    }
    if (this.disposed) return;
    this.updates.scheduleAutomatic(() => void this.checkForUpdatesAutomatically());
    if (!browserMode) await this.engines.finishPreparation(engine);
  }
  private async safeInvoke<T>(command: string, fallback: T): Promise<T> {
    try {
      return await window.TauriBridge.invoke<T>(command);
    } catch (error) {
      console.warn(`[Meowcal] ${command} unavailable`, error);
      return fallback;
    }
  }
  private async setupEvents(): Promise<boolean> {
    const ready = await this.listeners.listen([
      this.sessionStatus.listen(),
      this.displays.start(),
      window.TauriBridge.event.listen("engine-wizard-closed", (event) =>
        this.initialSetup.closed(event.payload),
      ),
      this.settingsWriter.listenOverlayEdits(this),
      window.TauriBridge.event.listen("check-repair-requested", this.onRepairRequest),
      window.TauriBridge.event.listen("start-recovery-requested", ({ payload }) => {
        if (typeof payload === "string" && payload === this.snapshot.startFailure?.requestId)
          this.onStartRecovery();
      }),
      this.preparation.listen(),
      this.automatic.listen(),
      listenForRepairedPacks(this),
    ]);
    // A shortcut can start a session as soon as it is registered.
    return ready && this.shortcuts.listen(this.listeners);
  }
  dispose(): void {
    this.disposed = true;
    this.automatic.cancel();
    this.preparation.detach();
    this.engines.dispose();
    this.updates.dispose();
    if (this.selectionRequest) {
      void window.TauriBridge.invoke("complete_area_selection", {
        requestId: this.selectionRequest,
        region: null,
      }).catch(() => {});
      this.selectionRequest = null;
    }
    if (this.overlaySaveId !== null) window.clearTimeout(this.overlaySaveId);
    if (this.noticeTimer !== null) window.clearTimeout(this.noticeTimer);
    this.listeners.dispose();
  }

  setScreen(screen: AppScreen): void {
    this.publish({ screen, notice: null });
    if (screen === "settings") void this.automatic.refresh();
  }
  async setUiLanguage(value: UiLanguage): Promise<void> {
    if (this.snapshot.busy === "loading") return;
    previewUiLanguage(value);
    this.publish({ settings: { ...this.snapshot.settings, uiLanguage: value } });
    await this.settingsWriter.saveLanguage(value).catch(() => {});
  }
  async setLanguage(...change: LanguageChange): Promise<void> {
    if (this.snapshot.running || this.snapshot.settingsRead === "error") return;
    const settings = applyLanguageSelection(this.snapshot.settings, ...change);
    this.settingsWriter.noteEdit(this.snapshot.settings, settings);
    this.publish({ settings, notice: null });
    await this.settingsWriter.save(settings, false).catch(() => {});
  }
  async selectRegion(): Promise<void> {
    if (this.snapshot.busy !== "idle") return;
    if (this.snapshot.running) {
      await this.stop();
      if (!this.snapshot.running) await this.start();
      return;
    }
    if (!(await this.chooseRegion(false))) return;
    if (
      !window.TauriBridge.isBrowserMode() &&
      this.snapshot.settingsSave.kind === "idle" &&
      (await this.automatic.mayPrewarm())
    )
      void this.engines.prewarm();
    // A start saves the area with the settings. Without one, save it here.
    void this.saveSettings(true).catch(() => {});
  }
  private async chooseRegion(startTranslation: boolean, shortcutMonitor?: Monitor) {
    if (this.disposed || this.selectionRequest || this.snapshot.running) return false;
    const requestId = crypto.randomUUID();
    this.selectionRequest = requestId;
    this.publish({ busy: "selecting", error: null, notice: null });
    try {
      const result = await window.TauriBridge.invoke<AreaSelectionOutcome>(
        "request_area_selection",
        { requestId, startTranslation, shortcutMonitor },
      );
      if (this.disposed) return false;
      if (result.requestId !== requestId)
        throw new Error("Area selection result did not match the request.");
      if (result.region) this.settingsWriter.noteNames(["Subtitle area"]);
      this.publish({
        busy: "idle",
        ...(result.region ? { region: result.region, error: null, captureWarning: null } : {}),
      });
      const exits = startTranslation && !result.startTranslation;
      if (result.region && exits) void this.saveSettings(true).catch(() => {});
      return result.region !== null && !exits;
    } catch (error) {
      const failure = startTranslation
        ? failedStart(this.snapshot, error, { areas: "drawn", monitor: shortcutMonitor })
        : { error: errorMessage(error) };
      this.publish({ busy: "idle", ...failure });
      return false;
    } finally {
      this.selectionRequest = null;
    }
  }
  async installRecognitionLanguage(): Promise<void> {
    const { languages, failure } = await installRecognitionLanguage(
      this.snapshot.settings.sourceLanguage,
    );
    this.publish({ ocrLanguages: languages, recognitionInstall: failure });
    if (failure) throw new Error(describeInstall(failure));
  }
  async installOcr(
    pack = !!forSettings(this.snapshot.settings, this.snapshot.ocrLanguages).offer,
  ): Promise<void> {
    await installFromHome(this, pack);
  }
  async openSetup(): Promise<void> {
    await window.TauriBridge.invoke("open_engine_wizard").catch((error) =>
      this.publish({ error: errorMessage(error) }),
    );
  }
  async refresh(): Promise<void> {
    void refreshLanguageCatalog(this, true);
    const revision = ++this.refreshRevision;
    const before = this.snapshot;
    const engineFallback = window.TauriBridge.isBrowserMode()
      ? { phase: backendUnavailablePhase }
      : (this.snapshot.engine ?? {});
    const [engine, region, stored, display, languages] = await Promise.all([
      this.engines.read("refresh_engine_status", engineFallback),
      this.safeInvoke<CaptureRegion | null>("get_capture_region", this.snapshot.region),
      this.safeInvoke<Partial<AppSettings> | null>("get_settings", null),
      this.displays.read(),
      before.settingsRead === "error"
        ? this.safeInvoke<string[] | null>("get_ocr_languages", null)
        : null,
    ]);
    if (revision !== this.refreshRevision || this.disposed) return;
    const patch = settingsAfterRefresh(before, this.snapshot, stored);
    if (patch.settingsRead === "ready") acceptSavedUiLanguage(patch.settings?.uiLanguage);
    if (languages) patch.ocrLanguages = new Set(languages);
    this.publish({ region, ...display, ...patch });
    await this.engines.finishPreparation(engine);
  }
  /** "drawn" asks for an area first; "find" and "last" need none. */
  async start(areas: StartAreas = "drawn", shortcutMonitor?: Monitor): Promise<void> {
    if (
      this.disposed ||
      this.snapshot.running ||
      this.snapshot.busy !== "idle" ||
      this.selectionRequest ||
      (areas === "last" && !shortcutMonitor && !this.snapshot.lastAreas && !this.snapshot.region)
    )
      return;
    if (areas === "drawn" && !(await this.chooseRegion(true, shortcutMonitor))) return;
    if (this.automatic.shouldCheckOnStart() && !(await this.automatic.beforeStart())) return;
    if (this.disposed || this.snapshot.running) return;
    this.sessionStatus.reset();
    await this.preparation.start(shortcutMonitor, areas);
  }
  async stop(): Promise<void> {
    this.automatic.cancel();
    this.preparation.detach();
    this.publish({ busy: "stopping", error: null });
    try {
      await window.TauriBridge.invoke("stop_translation");
      this.sessionStatus.reset();
      this.publish({ running: false, busy: "idle", notice: "Translation stopped" });
    } catch (error) {
      this.publish({ busy: "idle", error: errorMessage(error) });
    }
  }
  async saveSettings(silent = false): Promise<void> {
    if (this.snapshot.settingsRead === "error")
      throw new Error("Couldn’t load settings. Check the app connection and try again.");
    if (silent) return this.settingsWriter.save(this.snapshot.settings);
    // The writer already published the error and retained the edit.
    await this.settingsWriter.retry().catch(() => {});
  }
  private async editSettings(edit: (settings: AppSettings) => void): Promise<void> {
    const settings = structuredClone(this.snapshot.settings);
    edit(settings);
    this.settingsWriter.noteEdit(this.snapshot.settings, settings);
    this.publish({ settings });
    await this.saveSettings(true).catch(() => {});
  }
  async setLogLevel(level: AppSettings["logging"]["level"]): Promise<void> {
    await this.editSettings((settings) => (settings.logging = { level }));
  }
  async setRecognitionPreset(value: keyof typeof recognitionPresets): Promise<void> {
    const preset = recognitionPresets[value];
    await this.editSettings((settings) => Object.assign(settings.translation.ocr, preset));
  }
  async setRecognition(choice: Partial<RecognitionChoice>): Promise<void> {
    await this.editSettings((settings) => applyRecognition(settings, choice));
    if (this.snapshot.screen === "settings") await this.automatic.refresh();
  }
  async setTranslateAllOcrText(enabled: boolean): Promise<void> {
    await this.editSettings((settings) => (settings.translation.translateAllOcrText = enabled));
  }
  async setNames(patch: NamesPatch): Promise<void> {
    await this.editSettings((settings) =>
      Object.assign(settings.translation, structuredClone(patch)),
    );
  }
  async updateOverlay(patch: HomeOverlayPatch): Promise<void> {
    const settings = structuredClone(this.snapshot.settings);
    settings.overlay = { ...settings.overlay, ...patch };
    this.publish({ settings });
    this.settingsWriter.markPending(patch);
    try {
      await window.TauriBridge.event.emit("overlay-settings-updated", patch);
    } catch (error) {
      this.publish({ error: errorMessage(error) });
    }
    if (this.overlaySaveId !== null) window.clearTimeout(this.overlaySaveId);
    this.overlaySaveId = window.setTimeout(() => {
      this.overlaySaveId = null;
      void this.saveSettings(true).catch(() => {});
    }, 250);
  }
  async setShowInScreenCapture(enabled: boolean): Promise<void> {
    this.settingsWriter.markPending({ showInScreenCapture: enabled });
    await this.editSettings((settings) => (settings.overlay.showInScreenCapture = enabled));
  }
  async updatePreference<K extends PreferenceKey>(kind: K, value: AppSettings[K]) {
    await this.editSettings((settings) => (settings[kind] = value));
  }
  async testTranslation(): Promise<void> {
    await runSampleTest(this, () => this.engines.ready());
  }
  async checkForUpdatesAutomatically(): Promise<void> {
    const completedAt = await this.updates.checkAutomatic(this.snapshot.settings, this.clock);
    if (completedAt === null) return;
    const settings = structuredClone(this.snapshot.settings);
    settings.lastUpdateCheckTimeMs = completedAt;
    this.publish({ settings });
    if (this.snapshot.settingsRead !== "ready") return;
    await this.updates.saveAutomaticCheckTime(completedAt);
  }
  async checkForUpdates(): Promise<void> {
    await this.updates.check("manual");
  }
  async installUpdate(): Promise<void> {
    await this.updates.install();
  }

  setDeveloperMode(enabled: boolean): void {
    localStorage.setItem("meowcal.developerMode", String(enabled));
    this.publish({ developerMode: enabled });
    this.hideDiagnosticsOutsideDeveloperMode();
  }
  private hideDiagnosticsOutsideDeveloperMode(): void {
    if (!this.snapshot.developerMode && this.snapshot.settings.overlay.showDiagnostics) {
      void this.updateOverlay({ showDiagnostics: false });
    }
  }
}
