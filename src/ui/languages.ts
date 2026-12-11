import { getLocale } from "../i18n";

export interface SubtitleLanguage {
  tag: string;
  aliases: string[];
  englishName: string;
  translation: boolean;
  canRead: boolean;
  embedded: boolean;
  windowsTag: string | null;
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

const byTag = new Map<string, SubtitleLanguage>();
export let sourceLanguages: readonly string[] = [];
export let targetLanguages: readonly string[] = [];
let loading: Promise<boolean> | undefined;

export function loadLanguageCatalog(
  fetch = async () => window.TauriBridge.invoke<SubtitleLanguage[]>("get_subtitle_languages"),
): Promise<boolean> {
  return (loading ??= fetch()
    .then((entries) => {
      for (const entry of entries) {
        for (const tag of [entry.tag, ...entry.aliases]) byTag.set(tag.toLowerCase(), entry);
      }
      const released = [...releasedValues.keys()]
        .map(resolveLanguage)
        .filter((entry) => entry !== undefined);
      const ordered = [...released, ...entries.filter((entry) => !releasedValues.has(entry.tag))];
      sourceLanguages = ordered
        .filter((entry) => entry.canRead)
        .map((entry) => selectionValue(entry.tag));
      targetLanguages = ordered
        .filter((entry) => entry.translation)
        .map((entry) => selectionValue(entry.tag));
      return true;
    })
    .catch(() => {
      loading = undefined;
      return false;
    }));
}

export function resolveLanguage(tag: string): SubtitleLanguage | undefined {
  return byTag.get(tag.trim().toLowerCase());
}

const names = new Map<string, Intl.DisplayNames>();

export function languageLabel(value: string): string {
  const entry = resolveLanguage(value);
  if (!entry) return value;
  const locale = getLocale();
  let display = names.get(locale);
  if (!display && typeof Intl.DisplayNames === "function") {
    display = new Intl.DisplayNames(locale, { type: "language", fallback: "none" });
    names.set(locale, display);
  }
  return display?.of(entry.tag) ?? entry.englishName;
}

export function canSwap(source: string, target: string): boolean {
  return !!resolveLanguage(target)?.canRead && !!resolveLanguage(source)?.translation;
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

export function applyLanguageSelection<T extends LanguagePair>(
  pair: T,
  kind: "source" | "target",
  value: string,
): T {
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
