import { getLocale } from "../i18n";

export type ReaderMode = "automatic" | "windows" | "ppOcrV6" | "legacyPpOcrV6";
export type CatalogReader = (
  | { kind: "embedded" }
  | { kind: "pack"; id: string; installed: boolean; size: number }
  | { kind: "windows"; tag: string }
) & { modes: ReaderMode[] };

export interface SubtitleLanguage {
  tag: string;
  script: string;
  aliases: string[];
  englishName: string;
  promptName?: { en: string; zh: string };
  translation: boolean;
  canRead: boolean;
  readers: CatalogReader[];
}

// Picker order and the values v0.15.0 can read when a user changes the pair.
const releasedValues = new Map([
  ["zh-Hans", "zh-CN"],
  ["zh-Hant", "zh-TW"],
  ["ja", "ja-JP"],
  ["ko", "ko-KR"],
  ["en", "en-US"],
  ["es", "es-ES"],
  ["fr", "fr-FR"],
  ["de", "de-DE"],
]);

const heldBackTargets = new Set([
  "mn", // Both cues and retries missed Cyrillic. [x64 smoke](../../docs/evidence/2026-12-11-hy-mt-targets-x64.md)
  "kk", // The second cue and its retry used Arabic script. [x64 smoke](../../docs/evidence/2026-12-11-hy-mt-targets-x64.md)
]);

const byTag = new Map<string, SubtitleLanguage>();
export let languages: ReadonlyArray<{ value: string }> = [];
export let sourceLanguages: typeof languages = [];
/** Why the last read of the catalog failed; cleared by a successful one. */
export let catalogError: unknown;
let revision = 0;
let loading: Promise<boolean> | undefined;

export function reloadLanguageCatalog() {
  ++revision;
  loading = undefined;
  return loadLanguageCatalog();
}

export function loadLanguageCatalog(
  fetch = async () => window.TauriBridge.invoke<SubtitleLanguage[]>("get_subtitle_languages"),
): Promise<boolean> {
  const reading = revision;
  return (loading ??= fetch()
    .then((entries) => {
      if (reading !== revision) return false;
      if (!Array.isArray(entries) || !entries.length)
        throw new Error("CORE_LANGUAGE_CATALOG_INVALID");
      byTag.clear();
      for (const entry of entries) {
        for (const tag of [entry.tag, ...entry.aliases]) byTag.set(tag.toLowerCase(), entry);
      }
      const released = [...releasedValues.keys()]
        .map(resolveLanguage)
        .filter((entry) => entry !== undefined);
      const ordered = [...released, ...entries.filter((entry) => !releasedValues.has(entry.tag))];
      const choice = (entry: SubtitleLanguage) => ({ value: selectionValue(entry.tag) });
      languages = ordered
        .filter((entry) => entry.translation && !heldBackTargets.has(entry.tag))
        .map(choice);
      sourceLanguages = ordered.filter((entry) => entry.canRead).map(choice);
      catalogError = undefined;
      return true;
    })
    .catch((error: unknown) => {
      if (reading !== revision) return false;
      loading = undefined;
      catalogError = error;
      return false;
    }));
}

export function resolveLanguage(tag: string): SubtitleLanguage | undefined {
  return byTag.get(tag.trim().toLowerCase());
}

export function isSourceLanguage(value: string): boolean {
  return !!resolveLanguage(value)?.canRead;
}

export function languageLabel(value: string): string {
  const entry = resolveLanguage(value);
  return entry ? localizedName(entry, getLocale()) : value;
}

const formatters = new Map<string, Intl.DisplayNames>();

export function localizedName(entry: SubtitleLanguage, locale: string): string {
  // WebView2's locale data lacks some names (Tibetan in Chinese); the catalog's
  // Chinese name keeps a Chinese UI from showing English there.
  const fallback = (locale.startsWith("zh") && entry.promptName?.zh) || entry.englishName;
  if (typeof Intl.DisplayNames !== "function") return fallback;
  let formatter = formatters.get(locale);
  if (!formatter) {
    formatter = new Intl.DisplayNames([locale], { type: "language", fallback: "none" });
    formatters.set(locale, formatter);
  }
  return formatter.of(entry.tag) ?? fallback;
}

export function selectionValue(tag: string): string {
  const entry = resolveLanguage(tag);
  return entry ? (releasedValues.get(entry.tag) ?? entry.tag) : tag;
}

export function sameLanguage(a: string, b: string): boolean {
  return a === b || (resolveLanguage(a)?.tag ?? a) === (resolveLanguage(b)?.tag ?? b);
}

export interface LanguagePair {
  sourceLanguage: string;
  targetLanguage: string;
}

export function pairForSelection<T extends LanguagePair>(pair: T): T {
  return {
    ...pair,
    sourceLanguage: selectionValue(pair.sourceLanguage),
    targetLanguage: selectionValue(pair.targetLanguage),
  };
}

export function samePair(a: LanguagePair, b: LanguagePair): boolean {
  return (
    sameLanguage(a.sourceLanguage, b.sourceLanguage) &&
    sameLanguage(a.targetLanguage, b.targetLanguage)
  );
}

function fallbackLanguage(language: string): string {
  return sameLanguage(language, "en-US") ? "zh-CN" : "en-US";
}

export function ensureDistinctLanguagePair<T extends LanguagePair>(pair: T): T {
  if (!sameLanguage(pair.sourceLanguage, pair.targetLanguage)) return pair;
  return { ...pair, targetLanguage: fallbackLanguage(pair.sourceLanguage) };
}

export type LanguageChange = [side: "source" | "target", value: string] | [action: "swap"];

export function applyLanguageSelection<T extends LanguagePair>(
  pair: T,
  ...[kind, value]: LanguageChange
): T {
  if (kind === "swap") {
    return pairForSelection({
      ...pair,
      sourceLanguage: pair.targetLanguage,
      targetLanguage: pair.sourceLanguage,
    });
  }
  const next = pairForSelection({
    ...pair,
    [kind === "source" ? "sourceLanguage" : "targetLanguage"]: value,
  });
  if (!sameLanguage(next.sourceLanguage, next.targetLanguage)) return next;

  return {
    ...next,
    [kind === "source" ? "targetLanguage" : "sourceLanguage"]: fallbackLanguage(value),
  };
}
