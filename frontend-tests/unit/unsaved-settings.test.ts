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
      appearance: { ...appearance, family: "minimal", mode: "dark", theme: "aurora" },
      translation: { ...translation, translateAllOcrText: true },
    }),
  ).toEqual(["Languages", "Translate any text", "Theme", "Light or dark", "Palette"]);
  expect(changedSettings(defaultSettings, { ...defaultSettings, minimizeToTray: false })).toEqual([
    "Settings",
  ]);
});

it("says what is not saved and whether it works meanwhile", () => {
  const names = ["Text size", "Background"];
  expect(unsavedMessage(names, false)).toBe("Not saved: Text size and Background.");
  previewUiLanguage("zh-CN");
  expect(unsavedMessage(names, true)).toBe(
    "未保存：文字大小和背景。本次仍然生效，关闭妙影后可能恢复原设置。",
  );
  expect(unsavedMessage([], false)).toBe("更改尚未保存，请重试。");
});

it("names both acceleration switches in the interface language", () => {
  const { translation } = defaultSettings;
  const names = changedSettings(defaultSettings, {
    ...defaultSettings,
    translation: {
      ...translation,
      ocr: { ...translation.ocr, gpuDetection: true },
      localEngine: { ...translation.localEngine, cpuOnly: true },
    },
  });
  previewUiLanguage("zh-CN");
  expect(unsavedMessage(names, false)).toBe("未保存：CPU 兼容模式和GPU 文字检测加速。");
});
