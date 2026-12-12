import { getLocale } from "../i18n";
import { localizedName, resolveLanguage, type SubtitleLanguage } from "./languages";

export type LanguageSide = "source" | "target";
export type Choice = { value: string };

function storageKey(side: LanguageSide): string {
  return `meowcal.recentLanguages.${side}`;
}

export function recentLanguages(side: LanguageSide): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(storageKey(side)) ?? "[]");
    return Array.isArray(stored) ? stored.filter((tag) => typeof tag === "string").slice(0, 5) : [];
  } catch {
    return [];
  }
}

export function rememberLanguage(side: LanguageSide, value: string): void {
  const tag = resolveLanguage(value)?.tag;
  if (!tag) return;
  const tags = [tag, ...recentLanguages(side).filter((recent) => recent !== tag)];
  try {
    localStorage.setItem(storageKey(side), JSON.stringify(tags.slice(0, 5)));
  } catch {
    // The picker also works in a WebView that disallows local storage.
  }
}

// Traditional forms of the characters in Chinese language names. Folding both
// the query and the names to Simplified lets either script match.
const traditional = "體語韓馬蘭烏維爾盧緬賓來粵簡漢國話羅亞";
const simplified = "体语韩马兰乌维尔卢缅宾来粤简汉国话罗亚";
const toSimplified = new Map([...traditional].map((char, i) => [char, simplified[i]]));

function fold(text: string): string {
  return [...text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim()]
    .map((char) => toSimplified.get(char) ?? char)
    .join("");
}

function matches(entry: SubtitleLanguage, name: string, query: string): boolean {
  return [
    name,
    entry.englishName,
    entry.promptName?.zh ?? "",
    localizedName(entry, entry.tag),
    entry.tag,
    ...entry.aliases,
  ].some((key) => fold(key).includes(query));
}

export function searchLanguages(choices: readonly Choice[], text: string, recent: string[]) {
  const query = fold(text);
  return choices
    .flatMap(({ value }) => {
      const entry = resolveLanguage(value);
      if (!entry) return [];
      const name = localizedName(entry, getLocale());
      if (query && !matches(entry, name, query)) return [];
      const rank = recent.indexOf(entry.tag);
      return [{ value, name, rank: rank === -1 ? recent.length : rank }];
    })
    .sort((a, b) => a.rank - b.rank);
}
