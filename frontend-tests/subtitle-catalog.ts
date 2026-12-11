import registry from "../core/config/language-registry.v1.json";
import type { SubtitleLanguage } from "../src/ui/languages";

export const subtitleCatalog: SubtitleLanguage[] = registry.languages.map((language) => {
  const readers = (language.readers ?? []).filter((r) =>
    ["shipping", "admitted"].includes(r.evidence),
  );
  return {
    tag: language.tag,
    script: language.script,
    aliases: language.aliases ?? [],
    englishName: language.englishName,
    canRead: readers.length > 0,
    translation: language.translation,
    embedded: readers.some((r) => r.kind === "embedded" && r.id === "ppOcrV6"),
    windowsTag: readers.find((r) => r.kind === "windows")?.tag ?? null,
  };
});
