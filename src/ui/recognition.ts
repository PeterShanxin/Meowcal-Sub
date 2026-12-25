import { errorMessage } from "./error-copy";
import type {
  AppSettings,
  OcrEngine,
  ReaderProfile,
  SessionRecognition,
  UiSnapshot,
} from "./contracts";
import {
  languageLabel,
  reloadLanguageCatalog,
  resolveLanguage,
  sameLanguage,
  type CatalogReader,
} from "./languages";
import { t } from "../i18n";

export type PackOffer = Extract<CatalogReader, { kind: "pack" }>;

export function availability(
  source: string,
  engine: OcrEngine,
  installed: ReadonlySet<string>,
  profile: ReaderProfile,
  legacy = false,
) {
  const readers = resolveLanguage(source)?.readers ?? [];
  const mode =
    profile === "automatic"
      ? "automatic"
      : profile === "compatibility" || engine === "windows"
        ? "windows"
        : legacy
          ? "legacyPpOcrV6"
          : "ppOcrV6";
  const eligible = readers.filter((r) => r.modes.includes(mode));
  const first = eligible[0];
  const offer = first?.kind === "pack" && !first.installed ? first : undefined;
  const windows = eligible.find((r) => r.kind === "windows");
  const ready = eligible.some((r) => {
    if (r.kind === "pack") return r.installed;
    if (r.kind === "embedded") return true;
    return window.OcrLanguageTags.isOcrLanguageAvailable(installed, r.tag);
  });
  return { ready, offer, windowsTag: windows?.tag };
}

export function forSettings(settings: AppSettings, installed: ReadonlySet<string>) {
  const { engine, choice } = settings.translation.ocr;
  return availability(
    settings.sourceLanguage,
    engine,
    installed,
    profileOf(settings),
    !choice || choice === "unknown",
  );
}

/** How Windows reported an install attempt; see `ocr_language_packs::InstallOutcome`. */
export type InstallOutcome =
  | { status: "completed" | "restartRequired" | "restartPending" | "cancelled" }
  | { status: "failed"; code?: string | null };

/** An install attempt that did not leave the recognizer usable. */
export interface RecognitionInstall {
  source: string;
  outcome: Exclude<InstallOutcome["status"], "completed">;
  code?: string | null;
}

/**
 * Installs the source language's Windows recognizer, then lists languages again:
 * an install can report success while the recognizer only appears after a restart.
 */
export async function installRecognitionLanguage(source: string) {
  const tag = resolveLanguage(source)?.readers.find((r) => r.kind === "windows")?.tag;
  if (!tag) throw new Error("readerUnavailable");
  const outcome = await window.TauriBridge.invoke<InstallOutcome | null>("install_ocr_language", {
    languageTag: tag,
  });
  const languages = new Set(await window.TauriBridge.invoke<string[]>("get_ocr_languages"));
  if (window.OcrLanguageTags.isOcrLanguageAvailable(languages, tag))
    return { languages, failure: undefined };
  const status = outcome?.status ?? "failed";
  const failure: RecognitionInstall = {
    source,
    outcome: status === "completed" ? "restartRequired" : status,
    code: outcome && "code" in outcome ? outcome.code : undefined,
  };
  return { languages, failure };
}

/** Plain words for an install that did not leave the recognizer usable. */
export function describeInstall({ source, outcome, code }: RecognitionInstall): string {
  const language = languageLabel(source);
  switch (outcome) {
    case "restartRequired":
      return t("Restart Windows to finish installing {language} recognition.", { language });
    case "restartPending":
      return t(
        "Windows is waiting to restart after an update. Restart Windows, then install {language} recognition.",
        { language },
      );
    case "cancelled":
      return t(
        "{language} recognition was not installed because the installer was closed or not allowed to run.",
        { language },
      );
    case "failed":
      return code
        ? t(
            "Couldn’t install {language} recognition ({code}). Restart Windows and try again, or install it in Settings > Time & language > Language & region.",
            { language, code },
          )
        : t(
            "Couldn’t install {language} recognition. Restart Windows and try again, or install it in Settings > Time & language > Language & region.",
            { language },
          );
  }
}

export async function installSourcePack(source: string) {
  await window.TauriBridge.invoke("install_source_pack", { language: source });
  if (!(await reloadLanguageCatalog()))
    throw new Error("Could not refresh the recognition languages.");
}

export async function installFromHome(
  owner: { current(): UiSnapshot; publish(patch: Partial<UiSnapshot>): void },
  pack: boolean,
) {
  const session = owner.current();
  const source =
    (session.running && session.readerSession?.sourceLanguage) || session.settings.sourceLanguage;
  const repaired =
    session.startFailure?.source === source &&
    (pack ? ["packMissing", "packCorrupt"] : ["windowsLanguageMissing"]).includes(
      session.startFailure.message,
    )
      ? { startFailure: undefined }
      : {};
  owner.publish({
    busy: "saving",
    error: null,
    notice: pack ? "Downloading subtitle reader…" : "Opening Windows language setup…",
    recognitionInstall: undefined,
  });
  try {
    if (pack) {
      await installSourcePack(source);
      owner.publish({ busy: "idle", notice: "OCR check complete", ...repaired });
      return;
    }
    const { languages, failure } = await installRecognitionLanguage(source);
    // A failure stays on Home until the next attempt instead of expiring like a notice.
    owner.publish({
      busy: "idle",
      ocrLanguages: languages,
      recognitionInstall: failure,
      ...(!failure && repaired),
      notice: failure ? null : "{language} recognition installed.",
      noticeParameters: { language: languageLabel(source) },
    });
  } catch (error) {
    owner.publish({ busy: "idle", notice: null, error: errorMessage(error) });
  }
}

export function packLabel(pack: PackOffer) {
  return t("Install reader ({size} MB)", { size: (pack.size / 1_000_000).toFixed(1) });
}

export function upgradeHint(
  source: string,
  status?: SessionRecognition & { sourceLanguage: string },
) {
  if (
    status?.profile !== "automatic" ||
    !status.reason ||
    !sameLanguage(source, status.sourceLanguage)
  )
    return;
  const entry = resolveLanguage(source);
  const pack = entry?.readers.find((r) => r.modes.includes("automatic"));
  if (
    !entry ||
    pack?.kind !== "pack" ||
    pack.installed ||
    status.reader === "pack:" + pack.id ||
    localStorage.getItem(dismissalKey(entry.tag))
  )
    return;
  return { pack };
}

export function dismissalKey(source: string) {
  return "meowcal.readerHint." + (resolveLanguage(source)?.tag ?? source);
}

/** The choices that decide how much CPU a session takes. */
export interface RecognitionChoice {
  engine: OcrEngine;
  cpuOnly: boolean;
  gpuDetection?: boolean;
  choice?: ReaderProfile;
}

export type Profile = "automatic" | "compatibility";

/**
 * Automatic lets translation use the graphics card when Core can, and Core
 * then gives PP-OCRv6 its larger thread share. Compatibility avoids both the
 * graphics driver and PP-OCRv6's CPU load.
 */
export const profiles: Record<Profile, RecognitionChoice> = {
  automatic: { engine: "ppOcrV6", cpuOnly: false, choice: "automatic" },
  compatibility: { engine: "windows", cpuOnly: true, choice: "compatibility" },
};

export function profileOf(settings: AppSettings): Profile | "custom" {
  const { engine, choice } = settings.translation.ocr;
  const cpuOnly = settings.translation.localEngine.cpuOnly;
  // Compatibility promises CPU translation; without it the reader is a custom one.
  if (choice === "compatibility" && !cpuOnly) return "custom";
  if (choice && choice !== "unknown") return choice === "default" ? "automatic" : choice;
  const match = (Object.keys(profiles) as Profile[]).find(
    (name) => profiles[name].engine === engine && profiles[name].cpuOnly === cpuOnly,
  );
  return match ?? "custom";
}

/**
 * A profile or engine pick decides the reader. CPU compatibility suspends
 * acceleration without replacing the reader or its GPU preference.
 */
export function applyRecognition(settings: AppSettings, choice: Partial<RecognitionChoice>): void {
  if (choice.choice !== undefined || choice.engine !== undefined)
    settings.translation.ocr.choice = choice.choice ?? "custom";
  if (choice.engine !== undefined) settings.translation.ocr.engine = choice.engine;
  if (choice.gpuDetection !== undefined)
    settings.translation.ocr.gpuDetection = choice.gpuDetection;
  if (choice.cpuOnly !== undefined) settings.translation.localEngine.cpuOnly = choice.cpuOnly;
}
