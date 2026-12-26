import { afterEach, expect, it, vi } from "vitest";
import { setUiLanguage } from "../../src/i18n";
import { startFailure } from "../../src/ui/repair-next-step";
import { exitTranslation } from "../../src/scripts/overlay-session";
import type { TauriBridgeApi } from "../../src/ui/contracts";

afterEach(() => setUiLanguage("en"));

// Native start rejects with strings except for PREPARATION_CANCELLED, handled by TranslationPreparation.
const reasons = [
  // session_languages.rs and ocr/reader.rs
  ["chooseLanguage", "INVALID_LANGUAGE_PAIR", "readerUnavailable"],
  ["installLanguage", "windowsLanguageMissing"],
  ["reinstallReader", "packCorrupt", "packMissing"],
  ["repair", "initFailed", "CORE_LANGUAGE_CATALOG_INVALID"],
  // capture_target.rs, display_monitor.rs, area_selection.rs
  [
    "selectRegion",
    "The display changed. Select the subtitle area again.",
    "Select a subtitle area on the screen containing the app window.",
    "The subtitle area must fit inside one screen.",
    "This selection has expired. Open the area selector again.",
    "Cannot identify the display. Reconnect the screen and try again.",
    "Invalid display bounds",
    "The display has no device identity.",
    "Area selection interrupted",
    "An area selection is already open",
    "Selector window not found",
  ],
  // startup_gate.rs, session_lifecycle.rs, overlay/preparation.rs and overlay/mod.rs
  [
    "retryStart",
    "Application startup timed out while loading settings",
    "Application settings are not ready",
    "SETTINGS_NOT_SAVED",
    "Translation is already running",
    "Capture is still stopping. Please retry Stop.",
    "Capture task monitor disconnected.",
    "Overlay window not found - check tauri.conf.json",
    "Could not exclude the overlay from capture: denied",
    "Failed to show overlay: denied",
    "SetWindowPos failed: denied",
    "Failed to emit visibility event: unavailable",
  ],
  // engine_status.rs, Core ready, asset verification and engine launch
  [
    "repair",
    "The local translation engine is not ready yet.",
    "CORE_NOT_REGISTERED",
    "CORE_INCOMPATIBLE",
    "CORE_READY_TIMEOUT",
    "CORE_ENGINE_START_FAILED: ENGINE_START_FAILED: closed",
    "CORE_ENGINE_START_TIMEOUT: ENGINE_START_TIMEOUT: late",
    "CORE_CORE_ASSETS_UNVERIFIED: damaged",
    "CORE_CORE_RUNTIME_TREE_UNVERIFIED",
    "CORE_INFERENCE_FAILED",
    "CORE_ENGINE_ERROR",
    "CORE_ENGINE_PORT_SELECTION",
    "CORE_ENGINE_PROCESS_LIFETIME_ATTACH",
    "CORE_STORAGE_CREATE",
    "CORE_IMPORT_PROMOTE",
    "CORE_START_FAILED",
    "CORE_EXECUTABLE_MISSING",
  ],
  [
    "retryStart",
    "CORE_CORE_ASSETS_BUSY",
    "CORE_INSTALL_BUSY",
    "CORE_ENGINE_RUNTIME_BUSY",
    "CORE_INFERENCE_RECOVERING",
    "CORE_STDOUT_EOF",
    "CORE_REQUEST_TIMEOUT",
    "CORE_PROTOCOL_INVALID_JSON",
    "CORE_RESULT_INVALID",
    "CORE_TASK_FAILED",
  ],
];

for (const [action, ...messages] of reasons) {
  it.each(messages)("explains %s in both languages", (message) => {
    const en = startFailure(message);
    setUiLanguage("zh-CN");
    const zh = startFailure(message);
    for (const item of [en, zh]) {
      expect(item.action.kind).toBe(action);
      expect(item.text).not.toMatch(
        /CORE_|ENGINE_|SETTINGS_|technical details|技术详情|Translation couldn’t start.|无法启动翻译。/i,
      );
    }
    expect(zh.text).toMatch(/[一-龥]/);
    expect(zh.action.label).toMatch(/[一-龥]/);
    expect(en.text).not.toEqual(zh.text);
  });
}

it("names a full drive, which Check & Repair cannot free", () => {
  const start = (detail: string) =>
    startFailure(`CORE_ENGINE_DISK_SPACE: ENGINE_DISK_SPACE: ${detail}`);
  expect(start("at least 3.0 GB free is required")).toEqual({
    text: "Setup needs at least 3 GB of free space. Free some up, then try again.",
    action: { kind: "retryStart", label: "Try again" },
  });
  expect(start("Model: the drive is full").text).toBe(
    "The installation drive is full. Free up some space, then try again.",
  );
  setUiLanguage("zh-CN");
  expect(start("at least 3.0 GB free is required")).toEqual({
    text: "安装至少需要 3 GB 可用空间。清理出足够的空间后，再点“重试”。",
    action: { kind: "retryStart", label: "重试" },
  });
  // Windows could not report the free space.
  expect(start("Access is denied. (0x80070005)").action.kind).toBe("repair");
});

it.each(["en", "zh-CN"] as const)("keeps unknown details private in %s", (locale) => {
  setUiLanguage(locale);
  const detail = "C:/private https://private.invalid fictional subtitles";
  const fallback = startFailure("UNKNOWN: " + detail);
  expect(fallback.text).toBe(locale === "en" ? "Translation couldn’t start." : "无法启动翻译。");
  expect(fallback.action.kind).toBe("retryStart");
  for (const prefix of [
    "CORE_ENGINE_START_FAILED",
    "CORE_START_FAILED",
    "CORE_STORAGE_CREATE",
    "ENGINE_DOWNLOAD_HTTP",
  ])
    expect(startFailure(prefix + ": " + detail).text).not.toContain("private");
});

it.each(["initFailed", "packCorrupt", "INVALID_LANGUAGE_PAIR", "unknown"])(
  "routes %s after overlay exit",
  async (message) => {
    const invoke = vi.fn(),
      emit = vi.fn();
    const bridge = { invoke, event: { emit } } as unknown as TauriBridgeApi;
    const view = { kind: "failed", message, requestId: "current" };
    await exitTranslation(bridge, view, true);
    if (message === "initFailed") {
      expect(invoke).toHaveBeenCalledWith("exit_translation", {
        returnHome: true,
        openRepair: true,
      });
      expect(emit).not.toHaveBeenCalled();
    } else {
      expect(invoke).toHaveBeenCalledWith("exit_translation", { returnHome: true });
      expect(emit).toHaveBeenCalledWith("start-recovery-requested", "current");
    }
  },
);
