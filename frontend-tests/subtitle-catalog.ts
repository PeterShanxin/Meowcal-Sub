import registry from "../core/config/language-registry.v1.json";
import packs from "../core/config/ocr-packs.v1.json";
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
    promptName: language.promptName,
    canRead: readers.length > 0,
    translation: language.translation,
    readers: readers.map((r) => {
      if (r.kind === "windows" && "tag" in r)
        return {
          kind: "windows",
          tag: r.tag!,
          modes: ["en", "zh-Hans"].includes(language.tag)
            ? ["windows"]
            : language.tag === "ko" || readers.every((r) => r.kind === "windows")
              ? ["automatic", "windows", "legacyPpOcrV6"]
              : ["automatic", "windows"],
        };
      if (r.kind === "embedded")
        return { kind: "embedded", modes: ["automatic", "ppOcrV6", "legacyPpOcrV6"] };
      return {
        kind: "pack",
        modes: language.tag === "ko" ? ["automatic"] : ["automatic", "legacyPpOcrV6"],
        id: r.id!,
        installed: false,
        size: packs.find((p) => p.id === r.id)!.model.size,
      };
    }),
  };
});
