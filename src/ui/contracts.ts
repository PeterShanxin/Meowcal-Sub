import type { UiLanguage } from "../i18n";
import type { AppearancePreferences } from "./theme";
import type { DownloadEvent, UpdateStatus } from "./update-state";

export type AppScreen = "home" | "appearance" | "settings";
export type BusyState =
  "idle" | "loading" | "selecting" | "warming" | "starting" | "stopping" | "saving";
export type Tone = "neutral" | "success" | "warning" | "danger";

/** Glyphs drawn by `icons.ts`. */
export type IconName =
  | "heading"
  | "bold"
  | "italic"
  | "quote"
  | "code"
  | "link"
  | "list-bulleted"
  | "list-numbered"
  | "list-task"
  | "alert"
  | "area"
  | "arrow-right"
  | "check"
  | "check-circle"
  | "chevron-right"
  | "chevron-down"
  | "chevron-up"
  | "clock"
  | "close"
  | "copy"
  | "download"
  | "feedback"
  | "gear"
  | "home"
  | "image"
  | "info"
  | "lock"
  | "paperclip"
  | "play"
  | "history"
  | "redo"
  | "ring"
  | "shield"
  | "spinner"
  | "stop"
  | "subtitles"
  | "swap"
  | "text"
  | "update"
  | "wrench";

/** Additional drawings used only by the selection and translation windows. */
export type InlineIconName =
  IconName | "add-area" | "split-plate" | "merge-plate" | "reset-plate" | "exit";

export interface CaptureRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type OcrEngine = "ppOcrV6" | "windows";

export type ReaderProfile = "automatic" | "compatibility" | "custom";
export interface SessionRecognition {
  profile: ReaderProfile;
  choiceOrigin: "user" | "default" | "unknown";
  reader: string;
  reason: string | null;
}
export interface OcrConfig {
  gpuDetection: boolean;
  choice?: ReaderProfile | "default" | "unknown";
  confidenceThreshold: number;
  preprocessingEnabled: boolean;
  grayscale: boolean;
  contrastEnhancement: boolean;
  binarize: boolean;
  enableMultiPass: boolean;
  multiPassCount: number;
  validationStrictness: "permissive" | "moderate" | "strict";
  engine: OcrEngine;
}

export interface CaptureMonitor {
  deviceId: string;
  bounds: CaptureRegion;
  scaleFactor: number;
}

export interface PlatePreferences {
  pin: { x: number; y: number; monitor: CaptureMonitor } | null;
}

export interface OverlayConfig {
  subtitlePlate: PlatePreferences;
  fontSize: number;
  fontFamily: string;
  /** A preset's color for the dark plate, or any CSS color edited in by hand. */
  textColor: string;
  backgroundColor: string;
  offsetY: number;
  maxWidth: number;
  showDiagnostics: boolean;
  showInScreenCapture: boolean;
  /** Light plate with dark text instead of the default dark plate. */
  lightBackground: boolean;
  /** Plate opacity in percent, 0-100. */
  plateOpacity: number;
  /** Where a subtitle plate starts out, until the user drags it. */
  plateInitialPosition?: PlateInitialPosition;
}

export interface SubtitleTextColor {
  id: string;
  /** Color on a dark plate, and the value settings keep. */
  onDark: string;
  /** Its darker pair for a light plate. */
  onLight: string;
}

/** Optional cloud name detection. The API key is kept by the OS, not here. */
export interface NameCloudConfig {
  enabled: boolean;
  provider: string;
  baseUrl: string;
  model: string;
}

/** The two name settings, which the Translation page edits together. */
export type NamesPatch = Partial<Pick<TranslationConfig, "keepNames" | "nameCloud">>;

export interface TranslationConfig {
  enableLocalEngine: boolean;
  allowMockFallback: boolean;
  /** Session name table for Chinese and English subtitles. */
  keepNames: boolean;
  nameCloud: NameCloudConfig;
  promptMaxSourceChars: number;
  promptMaxContextChars: number;
  contextResetGapMs: number;
  translateAllOcrText: boolean;
  localEngine: { model: string | null; timeoutMs: number; cpuOnly: boolean };
  ocr: OcrConfig;
}

export type LogLevel = "off" | "basic" | "verbose";

export interface AppSettings {
  uiLanguage?: UiLanguage;
  logging: { level: LogLevel };
  sourceLanguage: string;
  targetLanguage: string;
  captureIntervalMs: number;
  overlay: OverlayConfig;
  translation: TranslationConfig;
  lastCaptureRegion?: CaptureRegion | null;
  /** Find subtitle areas on the screen when a session starts. */
  findSubtitles: boolean;
  /** Most subtitle areas opened automatically; `0` is no limit. */
  autoAreaLimit: number;
  /** Offer the place the subtitles moved to, while finding is off. */
  suggestNewPlace: boolean;
  minimizeToTray: boolean;
  appearance: AppearancePreferences;
  autoCheckUpdates?: boolean;
  lastUpdateCheckTimeMs?: number | null;
  [key: string]: unknown;
}

/** Settings the UI saves on their own, one value at a time. */
export type PreferenceKey =
  | "minimizeToTray"
  | "autoCheckUpdates"
  | "appearance"
  | "findSubtitles"
  | "autoAreaLimit"
  | "suggestNewPlace";

export interface EngineStatus {
  phase?: string;
  searching?: boolean;
  repairDownloads?: import("./setup-plan").CoreDownloads;
  missingDrive?: string;
  repairBytes?: number;
  repairPercent?: number | "checking";
  recoveryError?: string;
  serviceRunning?: boolean;
  acceleration?: "cpu" | "gpu" | "npu";
  message?: string;
  supportCode?: string;
  installed?: boolean;
  [key: string]: unknown;
}

export type InitialUpdate = Pick<
  UiSnapshot,
  "update" | "appVersion" | "installedFromMsi" | "storeManaged"
>;

export interface UiSnapshot {
  settingsRead: "loading" | "ready" | "error";
  settingsSave: import("./settings-writer").SettingsSaveState;
  screen: AppScreen;
  busy: BusyState;
  settings: AppSettings;
  region: CaptureRegion | null;
  engine: EngineStatus | null;
  ocrLanguages: ReadonlySet<string>;
  damagedPacks?: ReadonlySet<string>;
  running: boolean;
  error: string | null;
  captureFault?: { message: string; code: string; token?: string };
  notice: string | null;
  noticeParameters?: Record<string, string | number>;
  /** The latest non-fatal capture report for this session; capture keeps running. */
  captureWarning: string | null;
  /** Windows draws a border around a running capture that the app cannot hide (Windows 10). */
  captureBorder?: boolean;
  /** The last session left subtitle areas on this display that a new one can use. */
  lastAreas?: boolean;
  /** Set when this run started from a backup of the settings or from defaults. */
  settingsRecovery?: import("./settings-recovery-state").SettingsRecovery | null;
  readerSession?: SessionRecognition & { sourceLanguage: string };
  /** The last Windows recognizer install that did not leave the language usable. */
  recognitionInstall?: import("./recognition").RecognitionInstall;
  /** What Core is doing while Start waits for the engine, such as an Automatic trial. */
  startStep?: Pick<UiSnapshot, "notice" | "noticeParameters">;
  startFailure?: {
    message: string;
    requestId?: string;
    areas: StartAreas;
    monitor?: import("./shortcut-controller").ShortcutMonitor;
    source: string;
  };
  developerMode: boolean;
  update: UpdateStatus;
  storeManaged?: boolean;
  /** `null` until the app reports its own version, and always so in browser mode. */
  appVersion: string | null;
  /** True when this copy came from the MSI package, whose first update asks Windows twice. */
  installedFromMsi?: boolean;
  automatic?: import("./automatic-profile").AutomaticStatus | null;
  automaticFailure?: import("./automatic-profile").AutomaticFailure;
  accelerationOffer?: number;
  shortcuts?: import("./shortcut-settings").ShortcutStatus;
  shortcutError?: import("./shortcut-settings").ShortcutFailure | null;
  shortcutSaving?: boolean;
}

export type PlateInitialPosition = "below" | "above" | "cover";

/** How a session gets its first subtitle areas. */
export type StartAreas = "find" | "last" | "drawn";

export type PrimaryAction =
  "setup" | "repairFolder" | "installOcr" | "repair" | "selectRegion" | "start" | "stop" | "none";

export interface HomePresentation {
  state: "checking" | "notReady" | "ready" | "running" | "attention";
  statusLabel: string;
  title: string;
  description: string;
  action: PrimaryAction;
  actionLabel: string;
  actionIcon: IconName;
  actionDisabled: boolean;
  /**
   * Shown under the primary button only for what the title, description and
   * button do not already say: a warning, a reader fallback or a support code.
   */
  supportLine: string;
  /** Shown after `supportLine` in a monospace face so it can be read out exactly. */
  supportCode?: string;
  supportTone: Tone;
}

/** A newer release the updater has already verified the signature of. */
export interface PendingUpdate {
  version: string;
  notes: string | null;
  /**
   * Download and hand off to the installer. On Windows this never returns
   * normally: the installer requires the app to exit, so the process ends
   * inside this call.
   */
  install(onProgress: (event: DownloadEvent) => void): Promise<void>;
  close(): Promise<void>;
}

export interface UpdatesApi {
  currentVersion(): Promise<string>;
  /**
   * `null` means a source answered and nothing newer exists. `timeout` bounds
   * each source: GitHub, then the release mirror if GitHub fails.
   */
  check(options: { timeout: number }): Promise<PendingUpdate | null>;
  restart(): Promise<void>;
}

export interface TauriBridgeApi {
  invoke<T = unknown>(command: string, args?: Record<string, unknown> | ArrayBuffer): Promise<T>;
  isBrowserMode(): boolean;
  showBrowserModeIndicator?(container: HTMLElement): void;
  /** The identifier from Tauri's merged config; browser mode returns null. */
  appIdentifier?(): Promise<string | null>;
  appVersion?(): Promise<string | null>;
  event: {
    listen(eventName: string, callback: (event: { payload: unknown }) => void): Promise<() => void>;
    emit(eventName: string, payload: unknown): Promise<void>;
  };
  /** Absent outside Tauri: browser mode has no window to control. */
  windowControls?: {
    minimize(): Promise<void>;
    toggleMaximize(): Promise<void>;
    close(): Promise<void>;
    isMaximized(): Promise<boolean>;
  };
  /** Absent outside Tauri: browser mode has no installation to replace. */
  updates?: UpdatesApi;
}

declare global {
  interface Window {
    TauriBridge: TauriBridgeApi;
    OcrLanguageTags: {
      isOcrLanguageAvailable(installed: ReadonlySet<string>, selected: string): boolean;
    };
    /** What a subtitle style may be, owned by `overlay-appearance.js` for both windows. */
    OverlayAppearance: {
      FONT_SIZE_MIN: number;
      FONT_SIZE_MAX: number;
      TEXT_COLORS: readonly SubtitleTextColor[];
      clampFontSize(value: number): number;
      clampPlateOpacity(value: number): number;
      subtitleInk(style: Pick<OverlayConfig, "textColor" | "lightBackground">): string;
      textColorOption(textColor: string): SubtitleTextColor | undefined;
    };
  }
}

export interface AreaSelectionOutcome {
  requestId: string;
  region: CaptureRegion | null;
  startTranslation: boolean;
}
