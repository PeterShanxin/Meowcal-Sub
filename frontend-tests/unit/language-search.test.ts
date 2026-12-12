import { afterEach, describe, expect, it, vi } from "vitest";
import { confirmUiLanguage } from "../../src/i18n/index";
import { languages, resolveLanguage } from "../../src/ui/languages";
import { recentLanguages, rememberLanguage, searchLanguages } from "../../src/ui/language-search";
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

describe("recent languages", () => {
  function storage(initial: Record<string, string> = {}, failWrites = false) {
    const items = new Map(Object.entries(initial));
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => items.get(key) ?? null,
      setItem: (key: string, value: string) => {
        if (failWrites) throw new Error("storage disabled");
        items.set(key, value);
      },
    });
    return items;
  }

  afterEach(() => vi.unstubAllGlobals());

  it("keeps the five most recent tags per side, newest first, without duplicates", () => {
    storage();
    for (const value of ["en", "ja", "ko", "fr", "de", "es", "ja"])
      rememberLanguage("source", value);
    expect(recentLanguages("source")).toEqual(["ja", "es", "de", "fr", "ko"]);
    expect(recentLanguages("target")).toEqual([]);
  });

  it("ignores unknown values and tolerates unreadable or unwritable storage", () => {
    const items = storage({ "meowcal.recentLanguages.source": "not json" });
    expect(recentLanguages("source")).toEqual([]);
    items.set("meowcal.recentLanguages.source", JSON.stringify({ tag: "en" }));
    expect(recentLanguages("source")).toEqual([]);
    items.set("meowcal.recentLanguages.source", JSON.stringify(["en", 4, "ja"]));
    expect(recentLanguages("source")).toEqual(["en", "ja"]);
    rememberLanguage("source", "not-a-language");
    expect(recentLanguages("source")).toEqual(["en", "ja"]);
    storage({}, true);
    expect(() => rememberLanguage("target", "en")).not.toThrow();
  });

  it("ranks recent languages first in search results", () => {
    const ranked = searchLanguages(languages, "", ["ko", "ja"]).map(
      ({ value }) => resolveLanguage(value)!.tag,
    );
    expect(ranked.slice(0, 2)).toEqual(["ko", "ja"]);
  });
});
