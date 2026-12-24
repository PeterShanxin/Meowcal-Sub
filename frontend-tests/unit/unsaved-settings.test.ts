import { afterEach, expect, it } from "vitest";
import { previewUiLanguage } from "../../src/i18n/index";
import { defaultSettings } from "../../src/ui/settings-defaults";
import { changedSettings, unsavedMessage } from "../../src/ui/unsaved-settings";

afterEach(() => previewUiLanguage("en"));

it("names an edit by its label in Settings, and never drops one it does not know", () => {
  const { appearance, translation } = defaultSettings;
  expect(changedSettings(defaultSettings, structuredClone(defaultSettings))).toEqual([]);
  expect(
    changedSettings(defaultSettings, {
      ...defaultSettings,
      targetLanguage: "ko-KR",
      appearance: { ...appearance, theme: "aurora" },
      translation: { ...translation, translateAllOcrText: true },
    }),
  ).toEqual(["Languages", "Translate any text", "Theme"]);
  expect(changedSettings(defaultSettings, { ...defaultSettings, minimizeToTray: false })).toEqual([
    "Settings",
  ]);
});

it("says what is not saved and whether it works meanwhile", () => {
  const names = ["Text size", "Background"];
  expect(unsavedMessage(names, false)).toBe("Not saved: Text size and Background.");
  previewUiLanguage("zh-CN");
  expect(unsavedMessage(names, true)).toBe(
    "没存上：文字大小和背景。这次照常能用，关掉妙影后可能变回去。",
  );
  expect(unsavedMessage([], false)).toBe("更改尚未保存，请重试。");
});
