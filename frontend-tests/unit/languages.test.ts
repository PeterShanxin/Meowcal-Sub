import { describe, expect, it, vi } from "vitest";
import {
  applyLanguageSelection,
  ensureDistinctLanguagePair,
  languageLabel,
  sourceLanguages,
  targetLanguages,
  canSwap,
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
  expect(sourceLanguages).toEqual([
    "zh-CN",
    "zh-TW",
    "ja-JP",
    "ko-KR",
    "en-US",
    "es-ES",
    "fr-FR",
    "de-DE",
  ]);
  expect(targetLanguages.slice(0, 8)).toEqual(sourceLanguages);
  expect(targetLanguages).toHaveLength(38);
  expect(targetLanguages).toContain("id");
  expect(canSwap("en", "id")).toBe(false);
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
  expect(catalog.sourceLanguages).toEqual(["en-US"]);
  expect(catalog.targetLanguages).toEqual(["qaa"]);
  expect(catalog.languageLabel("qaa")).toBe(entry.englishName);
});
