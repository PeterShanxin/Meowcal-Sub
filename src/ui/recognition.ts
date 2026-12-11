import type { AppSettings, OcrEngine } from "./contracts";
import { resolveLanguage } from "./languages";

export function recognitionReady(
  source: string,
  engine: OcrEngine,
  installed: ReadonlySet<string>,
): boolean {
  const language = resolveLanguage(source);
  if (!language) return false;
  return (
    (engine === "ppOcrV6" && language.embedded) ||
    (!!language.windowsTag &&
      window.OcrLanguageTags.isOcrLanguageAvailable(installed, language.windowsTag))
  );
}

export async function installRecognitionLanguage(source: string): Promise<Set<string>> {
  const languageTag = resolveLanguage(source)?.windowsTag;
  if (!languageTag) throw new Error("OCR_UNAVAILABLE");
  await window.TauriBridge.invoke("install_ocr_language", { languageTag });
  return new Set(await window.TauriBridge.invoke<string[]>("get_ocr_languages"));
}

/** The choices that decide how much CPU a session takes. */
export interface RecognitionChoice {
  engine: OcrEngine;
  cpuOnly: boolean;
}

export type Profile = "automatic" | "compatibility";

/**
 * Automatic lets translation use the graphics card when Core can, and Core
 * then gives PP-OCRv6 its larger thread share. Compatibility avoids both the
 * graphics driver and PP-OCRv6's CPU load.
 */
export const profiles: Record<Profile, RecognitionChoice> = {
  automatic: { engine: "ppOcrV6", cpuOnly: false },
  compatibility: { engine: "windows", cpuOnly: true },
};

export function profileOf(settings: AppSettings): Profile | "custom" {
  const engine = settings.translation.ocr.engine;
  const cpuOnly = settings.translation.localEngine.cpuOnly;
  const match = (Object.keys(profiles) as Profile[]).find(
    (name) => profiles[name].engine === engine && profiles[name].cpuOnly === cpuOnly,
  );
  return match ?? "custom";
}

export function applyRecognition(settings: AppSettings, choice: Partial<RecognitionChoice>): void {
  if (choice.engine !== undefined) settings.translation.ocr.engine = choice.engine;
  if (choice.cpuOnly !== undefined) settings.translation.localEngine.cpuOnly = choice.cpuOnly;
}
