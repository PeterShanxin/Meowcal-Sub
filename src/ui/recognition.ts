import { errorMessage } from "./error-copy";
import type {
  AppSettings,
  OcrEngine,
  ReaderProfile,
  SessionRecognition,
  UiSnapshot,
} from "./contracts";
import {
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

export async function installRecognitionLanguage(source: string): Promise<Set<string>> {
  const tag = resolveLanguage(source)?.readers.find((r) => r.kind === "windows")?.tag;
  if (!tag) throw new Error("readerUnavailable");
  await window.TauriBridge.invoke("install_ocr_language", { languageTag: tag });
  return new Set(await window.TauriBridge.invoke<string[]>("get_ocr_languages"));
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
  owner.publish({
    busy: "saving",
    error: null,
    notice: pack ? "Downloading subtitle reader…" : "Opening Windows language setup…",
  });
  try {
    if (pack) await installSourcePack(source);
    else owner.publish({ ocrLanguages: await installRecognitionLanguage(source) });
    owner.publish({ busy: "idle", notice: "OCR check complete" });
  } catch (error) {
    owner.publish({ busy: "idle", notice: null, error: errorMessage(error) });
  }
}

const settledExact: Record<string, number> = {
  kk: 92.47,
  mn: 97.44,
  ru: 100,
  uk: 97.7,
  ta: 83.48,
  th: 90.45,
};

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
  return { pack, message: gateMessage(entry.tag) };
}

export const hasGateResult = (tag: string) => settledExact[tag] !== undefined;

/** What the admission gate measured for a language's downloadable reader. */
export function gateMessage(tag: string) {
  const accuracy = settledExact[tag];
  return accuracy === undefined
    ? t("A subtitle reader is available.")
    : t("In our tests, the downloadable reader read {percent}% of clear subtitle lines exactly.", {
        percent: accuracy,
      });
}

export function dismissalKey(source: string) {
  return "meowcal.readerHint." + (resolveLanguage(source)?.tag ?? source);
}

/** The choices that decide how much CPU a session takes. */
export interface RecognitionChoice {
  engine: OcrEngine;
  cpuOnly: boolean;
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
 * A profile or engine pick decides the reader; CPU-only alone moves only
 * translation, so it keeps the reader the user already has.
 */
export function applyRecognition(settings: AppSettings, choice: Partial<RecognitionChoice>): void {
  if (choice.choice !== undefined || choice.engine !== undefined)
    settings.translation.ocr.choice = choice.choice ?? "custom";
  if (choice.engine !== undefined) settings.translation.ocr.engine = choice.engine;
  if (choice.cpuOnly !== undefined) settings.translation.localEngine.cpuOnly = choice.cpuOnly;
}
