import { describe, expect, it } from "vitest";
import { confirmUiLanguage } from "../../src/i18n/index";
import { languages, resolveLanguage } from "../../src/ui/languages";
import { searchLanguages } from "../../src/ui/language-search";
import { subtitleCatalog } from "../subtitle-catalog";

const found = (query: string) =>
  searchLanguages(languages, query, []).map(({ value }) => resolveLanguage(value)!.tag);

const chineseNames: Array<[string, string]> = [
  ["繁体", "zh-Hant"],
  ["繁體", "zh-Hant"],
  ["简体", "zh-Hans"],
  ["簡體", "zh-Hans"],
  ["日语", "ja"],
  ["日語", "ja"],
  ["韩语", "ko"],
  ["韓語", "ko"],
  ["英语", "en"],
  ["英語", "en"],
  ["烏克蘭語", "uk"],
  ["乌克兰语", "uk"],
];

describe.each(["en", "zh-CN"] as const)("language search in the %s UI", (ui) => {
  it.each(chineseNames)("finds %s", (query, tag) => {
    confirmUiLanguage(ui);
    expect(found(query)).toContain(tag);
  });

  it("matches every Chinese catalog name", () => {
    confirmUiLanguage(ui);
    for (const { tag, promptName } of subtitleCatalog) {
      if (!promptName) continue;
      if (!languages.some(({ value }) => resolveLanguage(value)?.tag === tag)) continue;
      expect(found(promptName.zh), promptName.zh).toContain(tag);
    }
  });
});

describe("language search keys", () => {
  it("still matches English names, native names and tags", () => {
    expect(found("japan")).toContain("ja");
    expect(found("한국어")).toContain("ko");
    expect(found("zh-hant")).toContain("zh-Hant");
  });
});
