import { t } from "../i18n";
import type { AppSettings } from "./contracts";
import { errorMessage } from "./error-copy";
import { recentLanguages } from "./language-search";
import {
  catalogError,
  ensureDistinctLanguagePair,
  loadLanguageCatalog,
  samePair,
  type LanguagePair,
} from "./languages";
import type { PackEvent } from "./recognition-packs";
import { appProgramFailure } from "./store-repair";
import { preferDisplayLanguage, SETUP_DONE_KEY, type CoreDownloads } from "./setup-plan";

interface SetupListener {
  /** Setup opened again. `existing` says that an engine is already installed. */
  reset(existing: boolean): void;
  /** Core reported a step of the engine install. */
  line(line: string): void;
  /** Core reported a step of a subtitle reader's download. */
  packLine(id: string, line: string): void;
}

/** Subscribes Setup to the native side. Each subscription is added to `unlisten` at once. */
export async function listenForSetup(
  unlisten: Array<() => void>,
  listener: SetupListener,
): Promise<void> {
  const { event } = window.TauriBridge;
  unlisten.push(
    await event.listen("wizard-reset", ({ payload }) => listener.reset(payload === true)),
  );
  unlisten.push(
    await event.listen("wizard-output", ({ payload }) => {
      const { line } = payload as { line?: string };
      if (line) listener.line(line);
    }),
  );
  unlisten.push(
    await event.listen("recognition-pack", ({ payload }) => {
      const pack = payload as PackEvent;
      if (pack.state === "progress") listener.packLine(pack.id, pack.line);
    }),
  );
}

/** The stored settings. A first run starts with the pair that fits this PC. */
export async function loadSettings(existingEngine: boolean): Promise<AppSettings> {
  const firstRun = !existingEngine && localStorage.getItem(SETUP_DONE_KEY) !== "true";
  const [settings] = await Promise.all([
    window.TauriBridge.invoke<AppSettings>("get_settings"),
    loadLanguageCatalog(),
  ]);
  const unusable = errorMessage(catalogError);
  if (appProgramFailure(unusable)) throw catalogError;
  const pair = ensureDistinctLanguagePair(settings);
  return firstRun
    ? preferDisplayLanguage(pair, navigator.languages, recentLanguages("source")[0])
    : pair;
}

/** Replaces the app's own Core, and reports the download in words. */
export async function restoreCore(report: (label: string) => void): Promise<void> {
  const stop = await window.TauriBridge.event.listen("repair-progress", ({ payload }) => {
    const [step, percent] = /^Repair: program(?: (\d{1,3})%)?$/.exec(String(payload)) ?? [];
    if (percent) report(t("Downloading engine: {percent}%", { percent }));
    else if (step) report(t("Downloading engine…"));
  });
  try {
    await window.TauriBridge.invoke("wizard_restore_core");
  } finally {
    stop();
  }
}

/** Whether an engine is already installed when Setup opens. */
export async function hasEngine(): Promise<boolean> {
  if (window.TauriBridge.isBrowserMode()) return false;
  return window.TauriBridge.invoke<boolean>("wizard_existing_engine");
}

/** What an install would download, or null when this Core does not say. */
export async function loadDownloads(): Promise<CoreDownloads | null> {
  if (window.TauriBridge.isBrowserMode()) return null;
  return window.TauriBridge.invoke<CoreDownloads | null>("wizard_downloads").catch(() => null);
}

/** The languages that this PC can read already. */
export async function loadReaders(): Promise<ReadonlySet<string>> {
  const installed = await window.TauriBridge.invoke<string[]>("get_ocr_languages").catch(() => []);
  return new Set(installed ?? []);
}

/**
 * Saves only the chosen pair onto the latest stored settings, so an edit made
 * elsewhere while Setup was open is kept. Home picks the pair up when shown.
 */
export async function savePair({ sourceLanguage, targetLanguage }: LanguagePair): Promise<void> {
  const stored = await window.TauriBridge.invoke<AppSettings>("get_settings");
  if (samePair(stored, { sourceLanguage, targetLanguage })) return;
  await window.TauriBridge.invoke("save_settings", {
    settings: { ...stored, sourceLanguage, targetLanguage },
    preserveLanguages: false,
  });
}

export async function closeSetup(modelDownloaded: boolean, openPrivacy: boolean): Promise<void> {
  await window.TauriBridge.invoke("close_engine_wizard", {
    modelDownloaded,
    selectedModel: null,
    openPrivacy,
  });
}
