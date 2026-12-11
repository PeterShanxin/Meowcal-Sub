import { describe, expect, it, vi } from "vitest";
import {
  applyLanguageSelection,
  ensureDistinctLanguagePair,
  languageLabel,
  languages,
  sourceLanguages,
  samePair,
  selectionValue,
} from "../../src/ui/languages";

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
  expect(sourceLanguages.map(({ value }) => [value, languageLabel(value)])).toEqual([
    ["zh-CN", "Simplified Chinese"],
    ["zh-TW", "Traditional Chinese"],
    ["ja-JP", "Japanese"],
    ["ko-KR", "Korean"],
    ["en-US", "English"],
    ["es-ES", "Spanish"],
    ["fr-FR", "French"],
    ["de-DE", "German"],
  ]);
  expect(languages.slice(0, 8)).toEqual(sourceLanguages);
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

it("uses the two catalog flags independently and falls back to a registry display name", async () => {
  vi.resetModules();
  const catalog = await import("../../src/ui/languages");
  const entry = { aliases: [], embedded: false, windowsTag: null, englishName: "Fixture language" };
  await catalog.loadLanguageCatalog(async () => [
    { ...entry, tag: "en", translation: false, canRead: true },
    { ...entry, tag: "qaa", translation: true, canRead: false },
  ]);
  expect(catalog.sourceLanguages).toEqual([{ value: "en-US" }]);
  expect(catalog.languages).toEqual([{ value: "qaa" }]);
  expect(catalog.languageLabel("qaa")).toBe(entry.englishName);
});
