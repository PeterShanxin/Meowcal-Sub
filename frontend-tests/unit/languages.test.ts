import { describe, expect, it, vi } from "vitest";
import { subtitleCatalog } from "../subtitle-catalog";
import {
  applyLanguageSelection,
  ensureDistinctLanguagePair,
  languageLabel,
  languages,
  localizedName,
  sourceLanguages,
  samePair,
  selectionValue,
} from "../../src/ui/languages";

describe("language names", () => {
  it("falls back to the catalog's Chinese name when the locale data has none", () => {
    const tibetan = {
      tag: "bo",
      script: "Tibt",
      aliases: [],
      englishName: "Tibetan",
      promptName: { en: "Tibetan", zh: "藏语" },
      translation: true,
      canRead: false,
      readers: [],
    };
    vi.spyOn(Intl.DisplayNames.prototype, "of").mockReturnValue(undefined);
    try {
      expect(localizedName(tibetan, "zh-CN")).toBe("藏语");
      expect(localizedName(tibetan, "en")).toBe("Tibetan");
    } finally {
      vi.restoreAllMocks();
    }
  });
});

describe("language pair selection", () => {
  it("labels supported languages and preserves unknown values", () => {
    expect(languageLabel("ja-JP")).toBe("Japanese");
    expect(languageLabel("xx-XX")).toBe("xx-XX");
  });

  it("repairs an existing same-language pair", () => {
    expect(
      ensureDistinctLanguagePair({ sourceLanguage: "ja-JP", targetLanguage: "ja-JP" }),
    ).toEqual({ sourceLanguage: "ja-JP", targetLanguage: "en-US" });
  });

  it("moves the counterpart when a selection would make the pair identical", () => {
    expect(
      applyLanguageSelection(
        { sourceLanguage: "zh-CN", targetLanguage: "en-US" },
        "source",
        "en-US",
      ),
    ).toEqual({ sourceLanguage: "en-US", targetLanguage: "zh-CN" });

    expect(
      applyLanguageSelection(
        { sourceLanguage: "zh-CN", targetLanguage: "en-US" },
        "target",
        "zh-CN",
      ),
    ).toEqual({ sourceLanguage: "en-US", targetLanguage: "zh-CN" });
  });
});

it("keeps the released order, labels and write format", () => {
  expect(sourceLanguages.slice(0, 8).map(({ value }) => [value, languageLabel(value)])).toEqual([
    ["zh-CN", "Simplified Chinese"],
    ["zh-TW", "Traditional Chinese"],
    ["ja-JP", "Japanese"],
    ["ko-KR", "Korean"],
    ["en-US", "English"],
    ["es-ES", "Spanish"],
    ["fr-FR", "French"],
    ["de-DE", "German"],
  ]);
  expect(languages.slice(0, 8)).toEqual(sourceLanguages.slice(0, 8));
  expect(sourceLanguages).toHaveLength(22);
  expect(languages).toHaveLength(36);
  expect(languages).not.toContainEqual({ value: "mn" });
  expect(languages).not.toContainEqual({ value: "kk" });
  expect(languages).toContainEqual({ value: "bo" });
  expect(languages).toContainEqual({ value: "id" });
  expect(languageLabel("zh-Hant")).toBe(languageLabel("zh-TW"));
  expect(selectionValue("en")).toBe("en-US");
  expect(
    ensureDistinctLanguagePair({ sourceLanguage: "zh-Hant", targetLanguage: "zh-TW" }),
  ).toEqual({ sourceLanguage: "zh-Hant", targetLanguage: "en-US" });
  expect(
    samePair(
      { sourceLanguage: "zh-Hant", targetLanguage: "en" },
      { sourceLanguage: "zh-TW", targetLanguage: "en-US" },
    ),
  ).toBe(true);
  expect(
    applyLanguageSelection({ sourceLanguage: "zh-TW", targetLanguage: "en-US" }, "source", "en"),
  ).toEqual({ sourceLanguage: "en-US", targetLanguage: "zh-CN" });
});

it("writes both released values when only one side of a canonical pair changes", () => {
  expect(
    applyLanguageSelection({ sourceLanguage: "zh-Hant", targetLanguage: "en" }, "target", "de"),
  ).toEqual({ sourceLanguage: "zh-TW", targetLanguage: "de-DE" });
});

it("keeps why the catalog failed to load until a read succeeds", async () => {
  vi.resetModules();
  const catalog = await import("../../src/ui/languages");
  const error = "CORE_NOT_REGISTERED";
  expect(await catalog.loadLanguageCatalog(() => Promise.reject(error))).toBe(false);
  expect(catalog.catalogError).toBe(error);
  expect(await catalog.loadLanguageCatalog(async () => subtitleCatalog)).toBe(true);
  expect(catalog.catalogError).toBeUndefined();
});

it("uses the two catalog flags independently and falls back to a registry display name", async () => {
  vi.resetModules();
  const catalog = await import("../../src/ui/languages");
  const entry = {
    aliases: [],
    script: "Latn",
    readers: [],
    englishName: "Fixture language",
  };
  await catalog.loadLanguageCatalog(async () => [
    { ...entry, tag: "en", translation: false, canRead: true },
    { ...entry, tag: "qaa", translation: true, canRead: false },
  ]);
  expect(catalog.sourceLanguages).toEqual([{ value: "en-US" }]);
  expect(catalog.languages).toEqual([{ value: "qaa" }]);
  expect(catalog.languageLabel("qaa")).toBe(entry.englishName);
});
