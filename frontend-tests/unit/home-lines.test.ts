import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { barFit, homeLines, lastTrain, SMALL_BAR, stacksButtons } from "../../src/ui/home-lines";
import { loadLanguageCatalog } from "../../src/ui/languages";
import { subtitleCatalog } from "../subtitle-catalog";

beforeAll(async () => {
  vi.stubGlobal("window", {});
  await loadLanguageCatalog(async () => subtitleCatalog);
});
afterAll(() => vi.unstubAllGlobals());

describe("the line Minimal shows on Home", () => {
  it("is written in every language of the catalog, and no other", () => {
    expect(Object.keys(lastTrain).sort()).toEqual(subtitleCatalog.map(({ tag }) => tag).sort());
    expect(new Set(Object.values(lastTrain)).size).toBe(subtitleCatalog.length);
  });

  it("follows the chosen pair, with each side in its own direction", () => {
    const lines = homeLines("ja-JP", "ar");
    expect(lines?.source).toMatchObject({ text: lastTrain.ja, lang: "ja", dir: "ltr" });
    expect(lines?.target).toMatchObject({ text: lastTrain.ar, lang: "ar", dir: "rtl" });
    expect(homeLines("ja-JP", "xx")).toBeNull();
  });
});

describe("room for the controls on the seam", () => {
  it.each([
    [["日语", "中文（简体）"], "开始翻译", "使用上次区域", "wide"],
    [["Japanese", "Chinese (Simplified)"], "Start translation", "", "wide"],
    [["Japanese", "English"], "Start translation", "Use last areas", "tight"],
    [
      ["Chinese (Simplified)", "Chinese (Traditional)"],
      "Start translation",
      "Use last areas",
      "stacked",
    ],
  ])("%s with %s and %s is %s", (names, action, last, fit) => {
    expect(barFit(names, [action], last)).toBe(fit);
  });

  it("takes a second row sooner in the smallest window", () => {
    const names = ["Simplified Chinese", "English"];
    expect(barFit(names, ["Select subtitle area"], "")).toBe("wide");
    expect(barFit(names, ["Select subtitle area"], "", SMALL_BAR)).toBe("stacked");
    expect(barFit(["日语", "中文（简体）"], ["开始翻译"], "使用上次区域", SMALL_BAR)).toBe("tight");
  });

  it("stacks the buttons when their labels don't fit beside the drawing", () => {
    expect(stacksButtons("开始翻译", "使用上次区域")).toBe(false);
    expect(stacksButtons("Select subtitle area", "Use last areas")).toBe(true);
  });

  it("keeps the bar's rows for the longest thing its button says", () => {
    const names = ["Simplified Chinese", "Portuguese"];
    expect(barFit(names, ["Stop"], "Use last areas")).not.toBe("stacked");
    expect(barFit(names, ["Select subtitle area", "Stop"], "Use last areas")).toBe("stacked");
  });
});
