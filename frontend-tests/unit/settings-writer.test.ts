import { afterEach, describe, expect, it, vi } from "vitest";
import { SettingsWriter, type SettingsSaveState } from "../../src/ui/settings-writer";
import type { UiSnapshot } from "../../src/ui/contracts";
import { defaultSettings } from "../../src/ui/settings-defaults";
import { acceptSavedUiLanguage, getLocale, previewUiLanguage } from "../../src/i18n/index";

afterEach(() => vi.unstubAllGlobals());

describe("SettingsWriter", () => {
  it("names a pair that the island could not save, keeps older reminders, and retries both", async () => {
    let locked = true;
    const invoke = vi.fn(async () => {
      if (locked) throw "SETTINGS_NOT_SAVED: Failed to replace config.json";
    });
    vi.stubGlobal("window", { TauriBridge: { invoke } });
    const states: SettingsSaveState[] = [];
    const writer = new SettingsWriter((state) => states.push(state));
    writer.noteNames(["Text size"]);
    await writer.save(defaultSettings);
    const pair = { ...defaultSettings, sourceLanguage: "fr-FR", targetLanguage: "de-DE" };
    writer.pairChanged(false, { settingsRead: "ready", settings: pair });
    await vi.waitFor(() =>
      expect(states.at(-1)).toMatchObject({
        kind: "error",
        names: ["Text size", "Languages"],
        inUse: true,
      }),
    );
    expect(invoke).toHaveBeenLastCalledWith("save_settings", {
      settings: pair,
      preserveLanguages: true,
    });
    locked = false;
    await writer.retry();
    expect(states.at(-1)).toEqual({ kind: "idle" });
  });
  it("saves nothing over settings that Home has not read yet", () => {
    const invoke = vi.fn();
    vi.stubGlobal("window", { TauriBridge: { invoke } });
    const writer = new SettingsWriter(() => {});
    writer.pairChanged(false, { settingsRead: "loading", settings: defaultSettings });
    writer.pairChanged(false, { settingsRead: "error", settings: defaultSettings });
    expect(invoke).not.toHaveBeenCalled();
  });
  it("keeps the latest preview during queued saves and retries a failed dedicated language write", async () => {
    let fail = true;
    const writes: string[] = [];
    const invoke = vi.fn(async (command: string, args: { language?: string }) => {
      if (command === "set_ui_language") {
        if (fail) throw new Error("disk locked");
        writes.push(args.language!);
        acceptSavedUiLanguage(args.language);
      }
    });
    vi.stubGlobal("window", { TauriBridge: { invoke } });
    const states: SettingsSaveState[] = [];
    const writer = new SettingsWriter((state) => states.push(state));
    previewUiLanguage("zh-CN");
    await expect(writer.saveLanguage("zh-CN")).rejects.toThrow("disk locked");
    acceptSavedUiLanguage("en");
    expect(getLocale()).toBe("zh-CN");
    expect(states.at(-1)?.kind).toBe("error");
    fail = false;
    const first = writer.retry();
    previewUiLanguage("en");
    const second = writer.saveLanguage("en");
    previewUiLanguage("zh-CN");
    const third = writer.saveLanguage("zh-CN");
    await Promise.all([first, second, third]);
    expect(writes).toEqual(["zh-CN", "en", "zh-CN"]);
    expect(getLocale()).toBe("zh-CN");
    expect(states.at(-1)?.kind).toBe("idle");
    expect(invoke.mock.calls.every(([command]) => command === "set_ui_language")).toBe(true);
    await writer.save(defaultSettings);
    expect(writes).toHaveLength(3);
    acceptSavedUiLanguage("en");
    expect(getLocale()).toBe("en");
  });
  it("retries an unsaved Home language choice on the next edit, then preserves the saved pair", async () => {
    const invoke = vi.fn().mockRejectedValueOnce(new Error("locked")).mockResolvedValue(undefined);
    vi.stubGlobal("window", { TauriBridge: { invoke } });
    const writer = new SettingsWriter(() => {});
    const edited = { ...defaultSettings, sourceLanguage: "fr-FR", targetLanguage: "de-DE" };
    await expect(writer.save(edited, false)).rejects.toThrow("locked");
    await writer.save({ ...edited, autoCheckUpdates: false });
    await writer.save(edited);
    expect(invoke.mock.calls.map(([, args]) => args.preserveLanguages)).toEqual([
      false,
      false,
      true,
    ]);
  });
  it("keeps newer overlay edits through an in-flight save and retries only unsaved fields", async () => {
    let finish!: () => void;
    const invoke = vi
      .fn()
      .mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)))
      .mockRejectedValueOnce(new Error("disk locked"))
      .mockResolvedValue(undefined);
    vi.stubGlobal("window", { TauriBridge: { invoke } });
    const writer = new SettingsWriter(() => {});
    const settings = structuredClone(defaultSettings);
    settings.overlay.fontSize = 36;
    writer.markPending({ fontSize: 36 });
    const first = writer.save(settings);
    await Promise.resolve();
    settings.overlay.fontSize = 42;
    settings.overlay.lightBackground = true;
    writer.markPending({ fontSize: 42, lightBackground: true });
    const second = writer.save(settings);
    finish();
    await first;
    await expect(second).rejects.toThrow("disk locked");
    await writer.retry();
    await writer.save(settings);
    expect(invoke.mock.calls.map(([, args]) => args.editedOverlayFields)).toEqual([
      ["fontSize"],
      ["fontSize", "lightBackground"],
      ["fontSize", "lightBackground"],
      undefined,
    ]);
    expect(invoke.mock.calls[2][1].settings.overlay.fontSize).toBe(42);
  });
  it("lets the selector's capture visibility win over a queued Home edit of the same field", async () => {
    let finish!: () => void;
    let onCaptureVisibility!: (event: { payload: unknown }) => void;
    const invoke = vi
      .fn()
      .mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)))
      .mockResolvedValue(undefined);
    const listen = vi.fn(async (_event: string, handler: typeof onCaptureVisibility) => {
      onCaptureVisibility = handler;
      return () => {};
    });
    vi.stubGlobal("window", { TauriBridge: { invoke, event: { listen } } });
    const writer = new SettingsWriter(() => {});
    let snapshot = { settings: structuredClone(defaultSettings) } as UiSnapshot;
    await writer.listenOverlayEdits({
      current: () => snapshot,
      publish: (patch) => (snapshot = { ...snapshot, ...patch }),
    });
    const settings = structuredClone(defaultSettings);
    settings.overlay.fontSize = 30;
    writer.markPending({ fontSize: 30 });
    const first = writer.save(settings);
    await Promise.resolve();
    settings.overlay.showInScreenCapture = true;
    writer.markPending({ showInScreenCapture: true });
    const second = writer.save(settings);
    onCaptureVisibility({ payload: false });
    finish();
    await Promise.all([first, second]);
    expect(invoke.mock.calls[1][1].editedOverlayFields).toBeUndefined();
    expect(invoke.mock.calls[1][1].settings.overlay.showInScreenCapture).toBe(false);
    expect(snapshot.settings.overlay.showInScreenCapture).toBe(false);
  });

  it("does not replay a stale subtitle pair when only the UI language changes", async () => {
    const live = { ...structuredClone(defaultSettings), uiLanguage: "en" };
    const invoke = vi.fn(async (command: string, args: Record<string, unknown>) => {
      if (command === "save_settings") Object.assign(live, args.settings);
      if (command === "set_ui_language") live.uiLanguage = String(args.language);
    });
    vi.stubGlobal("window", { TauriBridge: { invoke } });
    const writer = new SettingsWriter(() => {});
    await writer.save(defaultSettings);
    Object.assign(live, { sourceLanguage: "ja-JP", targetLanguage: "en-US" });
    invoke.mockClear();
    await writer.saveLanguage("zh-CN");
    await writer.retry();
    expect(invoke.mock.calls).toEqual([["set_ui_language", { language: "zh-CN" }]]);
    expect(live).toMatchObject({
      sourceLanguage: "ja-JP",
      targetLanguage: "en-US",
      uiLanguage: "zh-CN",
    });
  });

  it("orders mixed edits and retries each outstanding field without replaying successful writes", async () => {
    let failLanguage = true;
    const invoke = vi.fn(async (command: string) => {
      if (command === "set_ui_language" && failLanguage) throw new Error("locked");
    });
    vi.stubGlobal("window", { TauriBridge: { invoke } });
    const writer = new SettingsWriter(() => {});
    const first = writer.save({ ...defaultSettings, sourceLanguage: "ja-JP" });
    const second = writer.saveLanguage("zh-CN");
    await first;
    await expect(second).rejects.toThrow("locked");
    failLanguage = false;
    await writer.retry();
    const third = writer.saveLanguage("en");
    const fourth = writer.save({ ...defaultSettings, sourceLanguage: "ko-KR" });
    await Promise.all([third, fourth]);
    expect(invoke.mock.calls.map(([command]) => command)).toEqual([
      "save_settings",
      "set_ui_language",
      "set_ui_language",
      "set_ui_language",
      "save_settings",
    ]);
  });

  it("leaves a failed settings snapshot untouched when saving or retrying only the language", async () => {
    const live = { ...structuredClone(defaultSettings), uiLanguage: "en" };
    let failSettings = true;
    let failLanguage = true;
    const invoke = vi.fn(async (command: string, args: Record<string, unknown>) => {
      if (command === "save_settings") {
        if (failSettings) throw new Error("settings locked");
        Object.assign(live, args.settings, { uiLanguage: live.uiLanguage });
      }
      if (command === "set_ui_language") {
        if (failLanguage) throw new Error("language locked");
        live.uiLanguage = String(args.language);
      }
    });
    vi.stubGlobal("window", { TauriBridge: { invoke } });
    const states: SettingsSaveState[] = [];
    const writer = new SettingsWriter((state) => states.push(state));
    await expect(writer.save(defaultSettings)).rejects.toThrow("settings locked");
    Object.assign(live, { sourceLanguage: "ja-JP", targetLanguage: "en-US" });
    failSettings = false;
    invoke.mockClear();
    await expect(writer.saveLanguage("zh-CN")).rejects.toThrow("language locked");
    failLanguage = false;
    await writer.saveLanguage("zh-CN");
    expect(invoke.mock.calls).toEqual([
      ["set_ui_language", { language: "zh-CN" }],
      ["set_ui_language", { language: "zh-CN" }],
    ]);
    expect(live).toMatchObject({
      sourceLanguage: "ja-JP",
      targetLanguage: "en-US",
      uiLanguage: "zh-CN",
    });
    expect(states.at(-1)).toMatchObject({ kind: "error", message: "settings locked" });
    await writer.retry(); // Only the explicit Retry action retries the other failed edit.
    expect(invoke.mock.calls.at(-1)?.[0]).toBe("save_settings");
    expect(live.sourceLanguage).toBe(defaultSettings.sourceLanguage);
    expect(live.uiLanguage).toBe("zh-CN");
    expect(states.at(-1)).toEqual({ kind: "idle" });
  });

  it("keeps a debounced appearance edit pending after a language-only save", async () => {
    vi.stubGlobal("window", { TauriBridge: { invoke: vi.fn().mockResolvedValue(undefined) } });
    const states: SettingsSaveState[] = [];
    const writer = new SettingsWriter((state) => states.push(state));
    writer.markPending({ fontSize: defaultSettings.overlay.fontSize });
    await writer.saveLanguage("zh-CN");
    expect(states.at(-1)?.kind).toBe("saving");
    await writer.save(defaultSettings);
    expect(states.at(-1)?.kind).toBe("idle");
  });
  it("retains an earlier in-flight settings failure until an explicit replacement succeeds", async () => {
    let reject!: (reason: Error) => void;
    const pending = new Promise<void>((_, fail) => (reject = fail));
    const invoke = vi.fn().mockReturnValueOnce(pending).mockResolvedValue(undefined);
    vi.stubGlobal("window", { TauriBridge: { invoke } });
    const states: SettingsSaveState[] = [];
    const writer = new SettingsWriter((state) => states.push(state));
    const failed = writer.save(defaultSettings).catch(() => {});
    const language = writer.saveLanguage("zh-CN");
    reject(new Error("settings unavailable"));
    await Promise.all([failed, language]);
    expect(invoke.mock.calls.map(([command]) => command)).toEqual([
      "save_settings",
      "set_ui_language",
    ]);
    expect(states.at(-1)).toMatchObject({ kind: "error", message: "settings unavailable" });
    await writer.save({ ...defaultSettings, sourceLanguage: "ko-KR" });
    expect(invoke.mock.calls.at(-1)?.[1].settings.sourceLanguage).toBe("ko-KR");
    expect(states.at(-1)).toEqual({ kind: "idle" });
  });

  it("does not retry a failed language change when ordinary settings are edited", async () => {
    const invoke = vi
      .fn()
      .mockRejectedValueOnce(new Error("language unavailable"))
      .mockResolvedValue(undefined);
    vi.stubGlobal("window", { TauriBridge: { invoke } });
    const states: SettingsSaveState[] = [];
    const writer = new SettingsWriter((state) => states.push(state));
    await expect(writer.saveLanguage("zh-CN")).rejects.toThrow("language unavailable");
    await writer.save(defaultSettings);
    expect(invoke.mock.calls.map(([command]) => command)).toEqual([
      "set_ui_language",
      "save_settings",
    ]);
    expect(states.at(-1)).toMatchObject({ kind: "error", message: "language unavailable" });
    await writer.retry();
    expect(invoke.mock.calls.at(-1)?.[0]).toBe("set_ui_language");
    expect(states.at(-1)).toEqual({ kind: "idle" });
  });
  it("continues after a rejected write and only reports the latest result", async () => {
    let reject!: (reason: unknown) => void;
    const first = new Promise<void>((_, fail) => {
      reject = fail;
    });
    const invoke = vi.fn().mockReturnValueOnce(first).mockResolvedValue(undefined);
    vi.stubGlobal("window", { TauriBridge: { invoke } });
    const states: SettingsSaveState[] = [];
    const writer = new SettingsWriter((state) => states.push(state));
    const failed = writer.save(defaultSettings).catch(() => {});
    const latest = writer.save({ ...defaultSettings, sourceLanguage: "ja-JP" });
    reject(new Error("disk full"));
    await Promise.all([failed, latest]);
    expect(states).toEqual([{ kind: "saving" }, { kind: "saving" }, { kind: "idle" }]);
    expect(invoke.mock.calls.at(-1)?.[1].settings.sourceLanguage).toBe("ja-JP");
  });

  it("names every setting that is in use but not in the file, until a save writes it", async () => {
    const unwritten = "SETTINGS_NOT_SAVED: Access is denied.";
    const invoke = vi.fn().mockRejectedValue(unwritten);
    vi.stubGlobal("window", { TauriBridge: { invoke } });
    const states: SettingsSaveState[] = [];
    const writer = new SettingsWriter((state) => states.push(state));
    const before = structuredClone(defaultSettings);

    await writer.save(before);
    expect(states.at(-1), "nothing was edited, so nothing is lost").toEqual({ kind: "idle" });

    writer.markPending({ fontSize: 40 });
    await writer.save({ ...before, overlay: { ...before.overlay, fontSize: 40 } });
    const after = { ...before, sourceLanguage: "ja-JP", findSubtitles: true };
    writer.noteEdit(before, after);
    await writer.save(after, false);
    expect(states.at(-1)).toEqual({
      kind: "error",
      message: unwritten,
      names: ["Text size", "Languages", "Find subtitles automatically"],
      inUse: true,
    });

    invoke.mockResolvedValue(undefined);
    await writer.retry();
    expect(states.at(-1)).toEqual({ kind: "idle" });
    invoke.mockRejectedValue(unwritten);
    await writer.save(after);
    expect(states.at(-1)).toEqual({ kind: "idle" });
  });

  it("keeps the name of a setting that was edited again while its first value was written", async () => {
    let finish!: () => void;
    const invoke = vi
      .fn()
      .mockReturnValueOnce(new Promise<void>((resolve) => (finish = resolve)))
      .mockRejectedValue("SETTINGS_NOT_SAVED: disk full");
    vi.stubGlobal("window", { TauriBridge: { invoke } });
    const states: SettingsSaveState[] = [];
    const writer = new SettingsWriter((state) => states.push(state));
    const settings = structuredClone(defaultSettings);
    writer.markPending({ fontSize: 30 });
    const first = writer.save(settings);
    await Promise.resolve();
    writer.markPending({ fontSize: 40 });
    const second = writer.save(settings);
    finish();
    await Promise.all([first, second]);
    expect(states.at(-1)).toMatchObject({ names: ["Text size"], inUse: true });
  });

  it("does not call an app language that only Home shows in use", async () => {
    const invoke = vi.fn().mockRejectedValue("SETTINGS_NOT_SAVED: locked");
    vi.stubGlobal("window", { TauriBridge: { invoke } });
    const states: SettingsSaveState[] = [];
    const writer = new SettingsWriter((state) => states.push(state));
    await writer.save(defaultSettings);
    invoke.mockRejectedValue("locked");
    await expect(writer.saveLanguage("zh-CN")).rejects.toBe("locked");
    expect(states.at(-1)).toMatchObject({ names: ["App language"], inUse: false });
  });

  it("drops the reminder once a language change wrote the whole config", async () => {
    const invoke = vi.fn().mockRejectedValueOnce("SETTINGS_NOT_SAVED: locked");
    vi.stubGlobal("window", { TauriBridge: { invoke } });
    const states: SettingsSaveState[] = [];
    const writer = new SettingsWriter((state) => states.push(state));
    writer.noteNames(["Text size"]);
    await writer.save(defaultSettings);
    expect(states.at(-1)).toMatchObject({ kind: "error", names: ["Text size"] });

    await writer.saveLanguage("en");
    expect(states.at(-1)).toEqual({ kind: "idle" });
  });

  it("drops the reminder, and the old value, once an overlay edit wrote the whole config", async () => {
    let onOverlayEdit!: (event: { payload: unknown }) => void;
    const invoke = vi.fn().mockRejectedValueOnce("SETTINGS_NOT_SAVED: locked");
    const listen = vi.fn(async (_event: string, handler: typeof onOverlayEdit) => {
      onOverlayEdit = handler;
      return () => {};
    });
    vi.stubGlobal("window", { TauriBridge: { invoke, event: { listen } } });
    const states: SettingsSaveState[] = [];
    const writer = new SettingsWriter((state) => states.push(state));
    await writer.listenOverlayEdits({ current: vi.fn(), publish: vi.fn() });
    writer.markPending({ fontSize: 40 });
    await writer.save(defaultSettings);
    expect(states.at(-1)).toMatchObject({ names: ["Text size"] });

    onOverlayEdit({ payload: null });
    expect(states.at(-1)).toEqual({ kind: "idle" });
    await writer.save(defaultSettings);
    expect(invoke.mock.calls.at(-1)?.[1]).not.toHaveProperty("editedOverlayFields");
  });

  it("does not name a language pair that the translation island saved since", async () => {
    vi.stubGlobal("window", {
      TauriBridge: { invoke: vi.fn().mockRejectedValue("SETTINGS_NOT_SAVED: locked") },
    });
    const states: SettingsSaveState[] = [];
    const writer = new SettingsWriter((state) => states.push(state));
    const edited = { ...defaultSettings, sourceLanguage: "ja-JP" };
    writer.noteEdit(defaultSettings, edited);
    await writer.save(edited, false);
    expect(states.at(-1)).toMatchObject({ names: ["Languages"] });
    writer.pairChanged(true, { settingsRead: "ready", settings: edited });
    expect(states.at(-1)).toEqual({ kind: "idle" });
  });

  it("owns a snapshot of each write and reports non-Error rejections", async () => {
    const invoke = vi.fn().mockRejectedValue("read-only volume");
    vi.stubGlobal("window", { TauriBridge: { invoke } });
    const states: SettingsSaveState[] = [];
    const writer = new SettingsWriter((state) => states.push(state));
    const settings = structuredClone(defaultSettings);
    const write = writer.save(settings);
    settings.overlay.fontSize = 48;
    await expect(write).rejects.toBe("read-only volume");
    expect(invoke.mock.calls[0][1].settings.overlay.fontSize).toBe(28);
    expect(states.at(-1)).toMatchObject({ kind: "error", message: "read-only volume" });
  });
});
