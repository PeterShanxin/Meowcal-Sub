import { normalizePreference } from "../i18n";
import { AUTO_AREA_LIMIT_DEFAULT, normalizeAutoAreaLimit } from "./auto-area-limit";
import type { AppSettings, OcrConfig, UiSnapshot } from "./contracts";
import { ensureDistinctLanguagePair } from "./languages";
import { defaultAppearance, savedAppearance } from "./theme";

type RecognitionPreset = Omit<OcrConfig, "engine" | "gpuDetection">;

const balanced: RecognitionPreset = {
  confidenceThreshold: 0.5,
  preprocessingEnabled: true,
  grayscale: true,
  contrastEnhancement: true,
  binarize: true,
  enableMultiPass: false,
  multiPassCount: 2,
  validationStrictness: "moderate",
};

export const defaultOcr: OcrConfig = { ...balanced, engine: "ppOcrV6", gpuDetection: false };

/** Quality presets leave the reader and its hardware preferences alone. */
export const recognitionPresets = {
  fast: { ...balanced, preprocessingEnabled: false, validationStrictness: "permissive" },
  balanced,
  accurate: {
    ...balanced,
    enableMultiPass: true,
    multiPassCount: 2,
    validationStrictness: "strict",
  },
} satisfies Record<string, RecognitionPreset>;

export const defaultSettings: AppSettings = {
  uiLanguage: "system",
  logging: { level: "basic" },
  sourceLanguage: "zh-CN",
  targetLanguage: "en-US",
  // Must track `default_config()` in src-tauri/src/config.rs so frontend defaults don't override backend.
  captureIntervalMs: 250,
  overlay: {
    subtitlePlate: { pin: null },
    fontSize: 28,
    fontFamily: "Segoe UI",
    textColor: "#FFFFFF",
    backgroundColor: "rgba(0, 0, 0, 0.72)",
    offsetY: 10,
    maxWidth: 0,
    showDiagnostics: false,
    showInScreenCapture: false,
    lightBackground: false,
    plateOpacity: 78,
    plateInitialPosition: "below",
  },
  translation: {
    enableLocalEngine: true,
    allowMockFallback: false,
    keepNames: true,
    nameCloud: { enabled: false, provider: "openai", baseUrl: "", model: "" },
    promptMaxSourceChars: 300,
    promptMaxContextChars: 600,
    contextResetGapMs: 6000,
    translateAllOcrText: false,
    localEngine: { model: null, timeoutMs: 30000, cpuOnly: false },
    ocr: defaultOcr,
  },
  findSubtitles: false,
  autoAreaLimit: AUTO_AREA_LIMIT_DEFAULT,
  suggestNewPlace: true,
  minimizeToTray: true,
  appearance: defaultAppearance,
  autoCheckUpdates: true,
  lastUpdateCheckTimeMs: null,
};

export function mergeSettings(value: Partial<AppSettings> | null): AppSettings {
  if (!value) return { ...structuredClone(defaultSettings), appearance: savedAppearance(null) };
  const base = defaultSettings.translation;
  const lastCheck = value.lastUpdateCheckTimeMs;
  return ensureDistinctLanguagePair({
    ...structuredClone(defaultSettings),
    ...value,
    uiLanguage: normalizePreference(value.uiLanguage),
    appearance: savedAppearance(value),
    autoCheckUpdates: value.autoCheckUpdates !== false,
    autoAreaLimit: normalizeAutoAreaLimit(value.autoAreaLimit),
    lastUpdateCheckTimeMs:
      typeof lastCheck === "number" && Number.isFinite(lastCheck) ? lastCheck : null,
    logging: {
      level: ["off", "basic", "verbose"].includes(value.logging?.level ?? "")
        ? value.logging!.level
        : "basic",
    },
    overlay: { ...defaultSettings.overlay, ...(value.overlay ?? {}) },
    translation: {
      ...base,
      ...(value.translation ?? {}),
      localEngine: { ...base.localEngine, ...(value.translation?.localEngine ?? {}) },
      nameCloud: { ...base.nameCloud, ...(value.translation?.nameCloud ?? {}) },
      ocr: { ...defaultOcr, ...(value.translation?.ocr ?? {}) },
    },
  });
}

export function initialSnapshot(): UiSnapshot {
  return {
    settingsRead: "loading",
    settingsSave: { kind: "idle" },
    screen: "home",
    busy: "loading",
    settings: structuredClone(defaultSettings),
    region: null,
    engine: null,
    ocrLanguages: new Set(),
    running: false,
    error: null,
    notice: null,
    captureWarning: null,
    developerMode: localStorage.getItem("meowcal.developerMode") === "true",
    update: { kind: "idle" },
    appVersion: null,
  };
}
