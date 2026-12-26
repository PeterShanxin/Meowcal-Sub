import { describe, expect, it } from "vitest";
import { describeCaptureWarning, describeError, visibleSupportCode } from "../../src/ui/error-copy";
import { setUiLanguage } from "../../src/i18n/index";

describe("main window error copy", () => {
  it("localizes recognition recovery instructions while preserving technical details", () => {
    const message =
      "Text recognition could not start: OCR_PIPE_FAILED: C:/Users/小明. Try the Compatibility profile in Settings.";
    setUiLanguage("zh-CN");
    expect(describeError(message).text).toBe(
      "文字识别未能启动。技术详情：OCR_PIPE_FAILED: C:/Users/小明",
    );
    expect(describeError(message).action?.kind).toBe("repair");
    expect(describeError({ code: "OCR_UNAVAILABLE" }).action?.kind).toBe("repair");
    const stopped = "Text recognition is not responding. Return to Home and restart translation.";
    expect(describeError(stopped)).toEqual({
      text: "文字识别没有响应。",
      action: { kind: "repair", label: "检查与修复" },
    });
    setUiLanguage("en");
    expect(describeError(stopped).text).toBe("Text recognition is not responding.");
    expect(describeError(message).text).toBe(
      "Text recognition could not start. Technical details: OCR_PIPE_FAILED: C:/Users/小明",
    );
  });
  it("explains each language change code in both locales without exposing the code", () => {
    for (const [code, englishReason, chineseReason] of [
      ["SESSION_CHANGED", /session changed/i, /会话已更改/],
      ["INVALID_LANGUAGE_PAIR", /two different supported languages/i, /两种不同/],
      ["OCR_UNAVAILABLE", /recognition could not open/i, /无法启动.*文字识别/],
      ["DISPLAY_UNAVAILABLE", /capture display or area/i, /显示器或选区不可用/],
      ["CAPTURE_STOP_FAILED", /capture is still stopping/i, /捕获仍在停止/],
      ["LANGUAGE_SAVE_FAILED", /could not be saved/i, /无法保存/],
      ["LANGUAGE_NOTIFY_FAILED", /could not restart/i, /未能重新启动/],
    ] as const) {
      setUiLanguage("en");
      expect(describeError({ code }).text).toMatch(englishReason);
      expect(describeError({ code }).text).not.toContain(code);
      setUiLanguage("zh-CN");
      expect(describeError({ code }).text).toMatch(chineseReason);
      expect(describeError({ code }).text).not.toContain(code);
    }
    setUiLanguage("en");
    expect(describeError("SESSION_CHANGED").text).toBe(
      describeError({ code: "SESSION_CHANGED" }).text,
    );
  });

  it("offers area selection when start fails because no area is selected", () => {
    expect(describeError("No capture region set. Please select an area first.")).toEqual({
      text: "Select the subtitle area before starting.",
      action: { kind: "selectRegion", label: "Select area" },
    });
  });

  it("offers repair when the engine is not ready to start", () => {
    expect(describeError("The local translation engine is not ready yet.").action).toEqual({
      kind: "repair",
      label: "Repair",
    });
  });

  it("shows an unclassified failure as reported, with no action", () => {
    expect(describeError("Screen capture failed")).toEqual({
      text: "Screen capture failed",
      action: null,
    });
  });
});

describe("capture warning copy", () => {
  it.each([
    [
      "Using GDI fallback - video content may not capture correctly",
      "Compatibility capture · Protected video may not be read",
    ],
    [
      "OCR language 'ja-JP' is not installed. Using system default. Install it: Windows Settings > Time & Language > Language & Region.",
      "Recognition language missing · Using Windows default",
    ],
    ["Capture paused", "Capture paused"],
  ])("describes %s", (message, text) => {
    expect(describeCaptureWarning(message)).toBe(text);
  });
});

it("offers a fresh download when reader files fail verification", () => {
  setUiLanguage("en");
  expect(describeError(new Error("packCorrupt"))).toEqual({
    text: "The reader files failed verification. Download the reader again.",
    action: { kind: "reinstallReader", label: "Download reader again" },
  });
  expect(describeError(new Error("packMissing")).action).toBeNull();
});

describe("visible support codes", () => {
  it.each([
    [{ code: "CAPTURE_FAILED" }, "CAPTURE_FAILED"],
    [new Error("CORE_INSTALL_TIMEOUT: Installation exceeded 30 minutes"), "CORE_INSTALL_TIMEOUT"],
    [
      "CORE_INSTALL_FAILED: ENGINE_MODEL_INTEGRITY_MISMATCH: hash mismatch",
      "ENGINE_MODEL_INTEGRITY_MISMATCH",
    ],
    [
      "CORE_ENGINE_DOWNLOAD_STREAM: ENGINE_DOWNLOAD_STREAM: private detail",
      "ENGINE_DOWNLOAD_STREAM",
    ],
    ["ENGINE_SAMPLE_TRANSLATION_FAILED", "ENGINE_SAMPLE_TRANSLATION_FAILED"],
    ["CORE_ENGINE_DOWNLOAD_PAGE: ENGINE_DOWNLOAD_PAGE: private detail", "ENGINE_DOWNLOAD_PAGE"],
    ["CORE_ENGINE_FILE_IN_USE: ENGINE_FILE_IN_USE: private detail", "ENGINE_FILE_IN_USE"],
    ["CORE_ENGINE_START_FAILED: ENGINE_START_FAILED: private detail", "ENGINE_START_FAILED"],
    ["CORE_ENGINE_START_TIMEOUT: ENGINE_START_TIMEOUT: private detail", "ENGINE_START_TIMEOUT"],
    ["CORE_ENGINE_DISK_SPACE: ENGINE_DISK_SPACE: private detail", "ENGINE_DISK_SPACE"],
    ["CORE_CORE_ASSETS_BUSY: CORE_ASSETS_BUSY: private detail", "CORE_ASSETS_BUSY"],
    ["UNTRUSTED_CODE: CORE_INSTALL_TIMEOUT: private detail", undefined],
    ["C:/example/ENGINE_DOWNLOAD_STREAM", undefined],
    ["APP_ERROR", undefined],
  ])("uses only an established reason in %s", (value, expected) => {
    expect(visibleSupportCode(value)).toBe(expected);
  });
});
