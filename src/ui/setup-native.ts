import type { AppSettings } from "./contracts";
import { samePair, type LanguagePair } from "./languages";
import type { PackEvent } from "./recognition-packs";
import type { CoreDownloads } from "./setup-plan";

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
