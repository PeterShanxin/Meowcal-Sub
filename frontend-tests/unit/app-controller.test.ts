import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppController } from "../../src/ui/app-controller";
import { locateEngineFolder, repairEngineFolder } from "../../src/ui/engine-status-controller";
import { deriveHomePresentation } from "../../src/ui/home-state";
import type { TauriBridgeApi, UiSnapshot } from "../../src/ui/contracts";

function createController(
  invoke: TauriBridgeApi["invoke"],
  emit: TauriBridgeApi["event"]["emit"] = vi.fn().mockResolvedValue(undefined),
  browserMode = true,
  updates?: TauriBridgeApi["updates"],
  clock?: () => number,
  onUsagePrivacy?: () => void,
): {
  controller: AppController;
  snapshots: UiSnapshot[];
  listeners: Map<string, (event: { payload: unknown }) => void>;
  storage: { getItem: ReturnType<typeof vi.fn>; setItem: ReturnType<typeof vi.fn> };
} {
  const snapshots: UiSnapshot[] = [];
  const listeners = new Map<string, (event: { payload: unknown }) => void>();
  const storage = { getItem: vi.fn(() => null), setItem: vi.fn() };
  const bridge: TauriBridgeApi = {
    invoke: (async (command, args) => {
      const result = await (args === undefined ? invoke(command) : invoke(command, args));
      if (
        command === "request_area_selection" &&
        !(args instanceof ArrayBuffer) &&
        result === undefined
      ) {
        return {
          requestId: args?.requestId,
          region: { x: 10, y: 800, width: 1200, height: 120 },
          startTranslation: args?.startTranslation,
        };
      }
      return result;
    }) as TauriBridgeApi["invoke"],
    isBrowserMode: () => browserMode,
    event: {
      listen: vi.fn((eventName, callback) => {
        listeners.set(eventName, callback);
        return Promise.resolve(() => listeners.delete(eventName));
      }),
      emit,
    },
    updates,
  };
  vi.stubGlobal("window", {
    TauriBridge: bridge,
    setTimeout: ((...args: Parameters<typeof setTimeout>) =>
      globalThis.setTimeout(...args)) as unknown as Window["setTimeout"],
    clearTimeout: ((id: Parameters<typeof clearTimeout>[0]) =>
      globalThis.clearTimeout(id)) as unknown as Window["clearTimeout"],
    setInterval: ((...args: Parameters<typeof setInterval>) =>
      globalThis.setInterval(...args)) as unknown as Window["setInterval"],
    clearInterval: ((id: Parameters<typeof clearInterval>[0]) =>
      globalThis.clearInterval(id)) as unknown as Window["clearInterval"],
  });
  vi.stubGlobal("localStorage", storage);
  return {
    controller: new AppController(
      (snapshot) => snapshots.push(snapshot),
      clock,
      undefined,
      undefined,
      onUsagePrivacy,
    ),
    snapshots,
    listeners,
    storage,
  };
}

describe("AppController settings persistence", () => {
  beforeEach(() => {
    vi.useRealTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("reloads Windows and subtitle languages after automatic recovery", async () => {
    vi.useFakeTimers();
    const invoke = vi.fn(async (name: string) => {
      if (name === "get_engine_status") return { phase: "folderMissing" };
      if (name === "refresh_engine_status") return { phase: "ready" };
      if (name === "get_ocr_languages") return ["ja-JP"];
    });
    const { controller } = createController(invoke as TauriBridgeApi["invoke"]);
    await controller.initialize();
    invoke.mockClear();
    await vi.advanceTimersByTimeAsync(5000);
    expect(invoke).toHaveBeenCalledWith("get_ocr_languages");
    expect(invoke).toHaveBeenCalledWith("get_subtitle_languages");
    controller.dispose();
  });

  it("shows model verification during offline repair", async () => {
    let finish!: () => void;
    const invoke = vi.fn(async (name: string) => {
      if (name.endsWith("engine_status")) return { phase: "folderMissing", repairBytes: 0 };
      if (name === "repair_engine_folder")
        return new Promise<void>((resolve) => (finish = resolve));
    });
    const { controller, listeners } = createController(invoke as TauriBridgeApi["invoke"]);
    await controller.initialize();
    const run = repairEngineFolder(controller);
    await vi.waitFor(() => expect(finish).toBeDefined());
    listeners.get("engine-repair-progress")!({ payload: "Repair: model 80%" });
    const percent = controller.current().engine?.repairPercent;
    finish();
    await run;
    controller.dispose();
    expect(percent).toBe(80);
  });

  it("keeps checking for a drive after a long unsuccessful search", async () => {
    vi.useFakeTimers();
    let polls = 0;
    const invoke = vi.fn(async (command: string) => {
      if (command === "get_engine_status") return { phase: "busy", searching: true };
      if (command !== "refresh_engine_status") return;
      if (++polls < 120) return { phase: "busy", searching: true };
      return polls === 120 ? { phase: "folderMissing" } : { phase: "ready" };
    });
    const { controller } = createController(invoke as TauriBridgeApi["invoke"]);
    await controller.initialize();
    await vi.advanceTimersByTimeAsync(124_999);
    expect(controller.current().engine?.phase).toBe("folderMissing");
    await vi.advanceTimersByTimeAsync(1);
    expect(controller.current().engine?.phase).toBe("ready");
    controller.dispose();
  });

  it("cancels before the repair progress listener is ready", async () => {
    const invoke = vi.fn(async (command: string) => {
      if (command.endsWith("engine_status")) return { phase: "folderMissing", repairBytes: 123 };
    });
    const { controller } = createController(invoke as TauriBridgeApi["invoke"]);
    await controller.initialize();
    const run = repairEngineFolder(controller);
    await repairEngineFolder(controller);
    await run;
    expect(invoke.mock.calls.map(([name]) => name)).not.toContain("repair_engine_folder");
    expect(controller.current().busy).toBe("idle");
    controller.dispose();
  });

  it("forwards a cancellation that arrives while the native command is starting", async () => {
    let registered = false;
    let cancelled = false;
    let finish!: () => void;
    const invoke = vi.fn(async (command: string) => {
      if (command.endsWith("engine_status")) return { phase: "folderMissing", repairBytes: 123 };
      if (command === "repair_engine_folder")
        return new Promise<void>((resolve) => (finish = resolve));
      if (command === "cancel_engine_repair" && registered) cancelled = true;
    });
    const { controller, listeners } = createController(invoke as TauriBridgeApi["invoke"]);
    await controller.initialize();
    const run = repairEngineFolder(controller);
    await vi.waitFor(() => expect(finish).toBeDefined());
    await repairEngineFolder(controller);
    registered = true;
    listeners.get("engine-repair-progress")!({ payload: "registered" });
    finish();
    await run;
    expect(cancelled).toBe(true);
    controller.dispose();
  });

  it("keeps polling while discovery hands off to a long offline engine start", async () => {
    vi.useFakeTimers();
    let polls = 0;
    const invoke = vi.fn(async (command: string) => {
      if (command === "get_engine_status") return { phase: "busy", searching: true };
      if (command === "refresh_engine_status")
        return ++polls > 120 ? { phase: "ready" } : { phase: "busy", searching: true };
    });
    const { controller } = createController(invoke as TauriBridgeApi["invoke"]);
    await controller.initialize();
    await vi.advanceTimersByTimeAsync(121_000);
    expect(controller.current().engine?.phase).toBe("ready");
    controller.dispose();
  });

  it("shows Home immediately while a slow drive is still being checked", async () => {
    vi.useFakeTimers();
    const invoke = vi.fn(async (command: string) => {
      if (command === "get_settings") return { translation: { localEngine: { model: "hy-mt" } } };
      if (command === "get_engine_status") return { phase: "busy", searching: true };
      if (command === "refresh_engine_status") return { phase: "ready" };
    });
    const { controller } = createController(invoke as TauriBridgeApi["invoke"], undefined, false);
    await controller.initialize();
    expect(invoke).toHaveBeenCalledWith("show_main_after_setup");
    expect(invoke).not.toHaveBeenCalledWith("open_engine_wizard");
    await vi.advanceTimersByTimeAsync(1000);
    expect(controller.current().engine?.phase).toBe("ready");
    controller.dispose();
  });

  it.each([
    ["cancelled", "ENGINE_REPAIR_CANCELLED", null],
    ["failed", "ENGINE_CREATE_MODEL_DIR", "Couldn’t save files."],
    ["offline", "ENGINE_DOWNLOAD_REQUEST", "Check your connection."],
    ["found while searching", "ENGINE_FOLDER_CHANGED", null],
  ])("handles a repair that was %s without opening Setup", async (_, code, error) => {
    const missing = { phase: "folderMissing", repairBytes: 1133080512 };
    let finish!: () => void;
    const invoke = vi.fn(async (command: string) => {
      if (command === "get_engine_status") return missing;
      if (command === "refresh_engine_status")
        return code === "ENGINE_FOLDER_CHANGED" ? { phase: "ready" } : missing;
      if (command === "repair_engine_folder")
        return new Promise((_, reject) => {
          finish = () => reject(code);
        });
      if (command === "cancel_engine_repair") finish();
    });
    const { controller, listeners } = createController(invoke as TauriBridgeApi["invoke"]);
    await controller.initialize();
    const run = repairEngineFolder(controller);
    await vi.waitFor(() => expect(finish).toBeDefined());
    listeners.get("engine-repair-progress")!({ payload: "Model: 50%" });
    const percent = controller.current().engine?.repairPercent;
    if (code === "ENGINE_REPAIR_CANCELLED") await repairEngineFolder(controller);
    else finish();
    await run;
    expect(controller.current().busy).toBe("idle");
    expect(controller.current().engine?.phase).toBe(
      code === "ENGINE_FOLDER_CHANGED" ? "ready" : "folderMissing",
    );
    expect(controller.current().error).toEqual(error ? expect.stringContaining(error) : null);
    expect(invoke).toHaveBeenCalledWith("repair_engine_folder", {
      expectedBytes: missing.repairBytes,
    });
    expect(invoke).not.toHaveBeenCalledWith("open_engine_wizard");
    expect(percent).toBeGreaterThan(0);
    expect(percent).toBeLessThan(100);
    controller.dispose();
  });

  it("waits for a disconnected drive on Home without opening Setup or changing settings", async () => {
    vi.useFakeTimers();
    const invoke = vi.fn(async (command: string) => {
      if (command === "get_settings") return { translation: { localEngine: { model: "hy-mt" } } };
      if (command === "get_engine_status") return { phase: "folderMissing" };
      if (command === "refresh_engine_status") return { phase: "notRunning" };
    });
    const { controller } = createController(invoke as TauriBridgeApi["invoke"], undefined, false);
    await controller.initialize();
    expect(deriveHomePresentation(controller.current()).action).toBe("repairFolder");
    expect(invoke).toHaveBeenCalledWith("show_main_after_setup");
    await vi.advanceTimersByTimeAsync(5000);
    expect(controller.current().engine?.phase).toBe("notRunning");
    expect(invoke.mock.calls.map(([name]) => name)).not.toContain("open_engine_wizard");
    expect(invoke.mock.calls.map(([name]) => name)).not.toContain("save_settings");
    controller.dispose();
  });

  it("ignores an outstanding poll and focus reads until adoption rolls back", async () => {
    vi.useFakeTimers();
    let release!: () => void;
    let fail!: (error: string) => void;
    let adopting = false;
    const invoke = vi.fn(async (command: string) => {
      if (command === "get_engine_status") return { phase: "folderMissing" };
      if (command === "plugin:dialog|open") return "E:\\cache";
      if (command === "locate_engine_folder") {
        adopting = true;
        return new Promise((_, reject) => (fail = reject));
      }
      if (command === "refresh_engine_status") {
        if (!release)
          return new Promise((resolve) => (release = () => resolve({ phase: "ready" })));
        return { phase: adopting ? "ready" : "folderMissing" };
      }
    });
    const { controller, snapshots } = createController(
      invoke as TauriBridgeApi["invoke"],
      undefined,
      false,
    );
    await controller.initialize();
    await vi.advanceTimersByTimeAsync(5000);
    const adoption = locateEngineFolder(controller);
    await vi.advanceTimersByTimeAsync(0);
    release();
    await vi.advanceTimersByTimeAsync(0);
    await controller.refresh();
    adopting = false;
    fail("ENGINE_FOLDER_SAVE");
    await adoption;
    expect(snapshots.some((s) => s.engine?.phase === "ready")).toBe(false);
    expect(controller.current().engine?.phase).toBe("folderMissing");
    expect(controller.current().error).toContain("save the new folder");
    controller.dispose();
  });

  it("retries a transient missing-folder poll failure", async () => {
    vi.useFakeTimers();
    let polls = 0;
    const invoke = vi.fn(async (command: string) => {
      if (command === "get_engine_status") return { phase: "folderMissing" };
      if (command === "refresh_engine_status") {
        if (!polls++) throw "CORE_STDOUT_EOF";
        return { phase: "ready" };
      }
    });
    const { controller } = createController(invoke as TauriBridgeApi["invoke"], undefined, false);
    await controller.initialize();
    await vi.advanceTimersByTimeAsync(5000);
    expect(controller.current().engine?.phase).toBe("folderMissing");
    expect(controller.current().error).toBeNull();
    await vi.advanceTimersByTimeAsync(5000);
    expect(controller.current().engine?.phase).toBe("ready");
    controller.dispose();
  });

  it("reloads the subtitle reader catalog when the engine comes back", async () => {
    vi.useFakeTimers();
    const invoke = vi.fn(async (command: string) => {
      if (command === "get_engine_status") return { phase: "folderMissing" };
      if (command === "refresh_engine_status") return { phase: "notRunning" };
    });
    const { controller } = createController(invoke as TauriBridgeApi["invoke"], undefined, false);
    await controller.initialize();
    invoke.mockClear();
    await vi.advanceTimersByTimeAsync(5000);
    expect(invoke).toHaveBeenCalledWith("get_subtitle_languages");
    controller.dispose();
  });

  it("refreshes after picker cancellation or rejection without starting a download", async () => {
    let pick = false;
    const invoke = vi.fn(async (command: string) => {
      if (command === "plugin:dialog|open") return pick ? "E:\\cache" : null;
      if (command === "locate_engine_folder") throw "ENGINE_FOLDER_RUNTIME";
      if (command === "refresh_engine_status") return { phase: "folderMissing" };
    });
    const { controller } = createController(invoke as TauriBridgeApi["invoke"]);
    await locateEngineFolder(controller);
    expect(invoke).toHaveBeenCalledWith("refresh_engine_status");
    expect(invoke).not.toHaveBeenCalledWith("locate_engine_folder", expect.anything());
    expect(controller.current().busy).toBe("idle");
    pick = true;
    await locateEngineFolder(controller);
    expect(invoke).toHaveBeenCalledWith("locate_engine_folder", { folder: "E:\\cache" });
    expect(
      invoke.mock.calls.filter(([command]) => command === "refresh_engine_status"),
    ).toHaveLength(2);
    expect(invoke).not.toHaveBeenCalledWith("wizard_install_engine");
    expect(controller.current().error).toContain("reuse the model");
    controller.dispose();
  });

  it("reads OCR packs during subscription but keeps a live language change ahead of settings", async () => {
    let finish!: (languages: string[]) => void;
    const packs = new Promise<string[]>((resolve) => {
      finish = resolve;
    });
    const invoke = vi.fn(async (command: string) => {
      if (command === "get_ocr_languages") return packs;
      if (command === "get_settings") return { sourceLanguage: "en-US", targetLanguage: "ja-JP" };
      return undefined;
    });
    const { controller, listeners } = createController(invoke as TauriBridgeApi["invoke"]);
    const starting = controller.initialize();
    expect(invoke).toHaveBeenCalledWith("get_ocr_languages");
    expect(invoke).not.toHaveBeenCalledWith("get_settings");
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("get_settings"));
    expect(controller.current().busy).toBe("loading");
    listeners.get("session-languages-changed")!({
      payload: { sessionId: 1, sourceLanguage: "fr-FR", targetLanguage: "de-DE" },
    });
    finish(["en-US", "fr-FR"]);
    await starting;
    expect(controller.current().ocrLanguages).toEqual(new Set(["en-US", "fr-FR"]));
    expect(controller.current().settings).toMatchObject({
      sourceLanguage: "fr-FR",
      targetLanguage: "de-DE",
    });
    controller.dispose();
    expect(listeners.size).toBe(0);
  });

  it.each(["complete", "dispose", "capture-status", "display-context-changed", "recognition-pack"])(
    "waits for every session and display listener before shortcuts (%s)",
    async (action) => {
      const invoke = vi.fn().mockResolvedValue(undefined);
      const { controller, listeners } = createController(invoke, undefined, false);
      const listen = window.TauriBridge.event.listen;
      let allow!: () => void;
      const pending = new Promise<void>((resolve) => {
        allow = resolve;
      });
      window.TauriBridge.event.listen = async (name, callback) => {
        if (name === "display-invalidated") await pending;
        if (name === action) throw new Error("Cannot subscribe");
        return listen(name, callback);
      };
      const starting = controller.initialize();
      const failure = action !== "complete" && action !== "dispose";
      if (failure) {
        await expect(starting).rejects.toThrow("Cannot subscribe");
        expect(listen).toHaveBeenCalledWith("subtitle-activity", expect.any(Function));
        expect(listeners.size).toBe(0);
      } else {
        await vi.waitFor(() => expect(listeners.has("recognition-pack")).toBe(true));
      }
      expect(listeners.has("translation-shortcut-invoked")).toBe(false);
      if (action === "dispose") controller.dispose();
      allow();
      if (failure) {
        // Initialization has already rejected. Verify the late registration also gets removed.
        await vi.waitFor(() => {
          expect(listen).toHaveBeenCalledWith("display-invalidated", expect.any(Function));
          expect(listeners.size).toBe(0);
        });
      } else await starting;
      if (action === "complete") {
        expect(listeners.has("translation-shortcut-invoked")).toBe(true);
        expect(listeners.has("display-invalidated")).toBe(true);
        controller.dispose();
      } else {
        expect(invoke).not.toHaveBeenCalledWith("get_translation_shortcuts");
        expect(invoke).not.toHaveBeenCalledWith("open_engine_wizard");
      }
      expect(listeners.size).toBe(0);
    },
  );

  it.each(["display-invalidated", "capture-status", "recognition-pack"])(
    "detaches ready listeners during startup while %s is still pending",
    async (delayed) => {
      const invoke = vi.fn().mockResolvedValue(undefined);
      const { controller, listeners } = createController(invoke, undefined, false);
      const listen = window.TauriBridge.event.listen;
      let resume!: () => void;
      const pending = new Promise<void>((resolve) => {
        resume = resolve;
      });
      window.TauriBridge.event.listen = async (name, callback) => {
        if (name === delayed) await pending;
        return listen(name, callback);
      };
      const starting = controller.initialize();
      await vi.waitFor(() => expect(listeners.has("engine-wizard-closed")).toBe(true));
      expect(listeners.has("display-context-changed")).toBe(true);
      expect(listeners.has("subtitle-activity")).toBe(true);
      controller.dispose();
      const stillActive = [...listeners.keys()];
      resume();
      await starting;
      expect(stillActive).toEqual([]);
      expect(listeners.size).toBe(0);
      expect(invoke).not.toHaveBeenCalledWith("open_engine_wizard");
    },
  );

  it.each([true, false])(
    "leaves Home closed when the delayed setup request succeeds=%s",
    async (success) => {
      vi.useFakeTimers();
      let resume!: () => void;
      const pending = new Promise<void>((resolve) => {
        resume = resolve;
      });
      const invoke = vi.fn(async (name: string) => {
        if (name !== "open_engine_wizard") return undefined;
        await pending;
        if (!success) throw new Error("Wizard unavailable");
      });
      const { controller } = createController(invoke as TauriBridgeApi["invoke"], undefined, false);
      const starting = controller.initialize();
      await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("open_engine_wizard"));
      controller.dispose();
      expect(vi.getTimerCount()).toBe(0);
      resume();
      await starting;
      expect(invoke).not.toHaveBeenCalledWith("show_main_after_setup");
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("skips the initial display read when Home closes during the version check", async () => {
    const invoke = vi.fn().mockResolvedValue(undefined);
    const { controller } = createController(invoke, undefined, false);
    let resume!: () => void;
    const pending = new Promise<string>((resolve) => {
      resume = () => resolve("app");
    });
    const identifier = vi.fn(() => pending);
    window.TauriBridge.appIdentifier = identifier;
    const starting = controller.initialize();
    await vi.waitFor(() => expect(identifier).toHaveBeenCalledOnce());
    controller.dispose();
    resume();
    await starting;
    expect(invoke).not.toHaveBeenCalledWith("get_display_context");
    expect(invoke).not.toHaveBeenCalledWith("open_engine_wizard");
  });

  it.each(["get_active_reader", "get_translation_shortcuts"])(
    "removes subscriptions before %s returns",
    async (delayed) => {
      let resume!: () => void;
      const pending = new Promise<void>((resolve) => {
        resume = resolve;
      });
      const invoke = vi.fn(async (name: string) => {
        if (name === "is_translation_running") return delayed === "get_active_reader";
        if (name === delayed) return pending;
        return undefined;
      });
      const { controller, listeners } = createController(
        invoke as TauriBridgeApi["invoke"],
        undefined,
        false,
      );
      const starting = controller.initialize();
      await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith(delayed));
      controller.dispose();
      const stillActive = [...listeners.keys()];
      resume();
      await starting;
      expect(stillActive).toEqual([]);
      expect(listeners.size).toBe(0);
      expect(invoke).not.toHaveBeenCalledWith("open_engine_wizard");
    },
  );

  it("keeps the committed island pair in Home and in the next unrelated save", async () => {
    const invoke = vi.fn().mockResolvedValue(undefined);
    const { controller, listeners } = createController(invoke);
    await controller.initialize();
    invoke.mockRejectedValueOnce(new Error("Fixture settings lock"));
    await controller.setLanguage("target", "es-ES");
    expect(controller.current().settingsSave.kind).toBe("error");
    const change = listeners.get("session-languages-changed")!;
    change({ payload: { sessionId: 3, sourceLanguage: "fr-FR", targetLanguage: "de-DE" } });
    change({ payload: { sessionId: 2, sourceLanguage: "en-US", targetLanguage: "ja-JP" } });
    await controller.saveSettings();
    expect(invoke).toHaveBeenLastCalledWith(
      "save_settings",
      expect.objectContaining({ preserveLanguages: true }),
    );
    await controller.updatePreference("autoCheckUpdates", false);
    expect(controller.current().settings).toMatchObject({
      sourceLanguage: "fr-FR",
      targetLanguage: "de-DE",
    });
    expect(invoke).toHaveBeenLastCalledWith("save_settings", {
      preserveLanguages: true,
      settings: controller.current().settings,
    });
    controller.dispose();
  });

  it("saves the automatic area limit, including no limit, with finding on", async () => {
    const invoke = vi.fn().mockResolvedValue(undefined);
    const { controller } = createController(invoke);
    await controller.updatePreference("findSubtitles", true);
    for (const limit of [4, 0]) {
      await controller.updatePreference("autoAreaLimit", limit);
      expect(controller.current().settings).toMatchObject({
        findSubtitles: true,
        autoAreaLimit: limit,
      });
      expect(invoke).toHaveBeenLastCalledWith("save_settings", {
        preserveLanguages: true,
        settings: controller.current().settings,
      });
    }
    controller.dispose();
  });

  it("persists logging choices without changing other settings", async () => {
    const invoke = vi.fn().mockResolvedValue(undefined);
    const { controller } = createController(invoke);
    const original = structuredClone(controller.current().settings);
    for (const level of ["verbose", "off", "basic"] as const) {
      await controller.setLogLevel(level);
      expect(controller.current().settings).toEqual({ ...original, logging: { level } });
      expect(invoke).toHaveBeenLastCalledWith("save_settings", {
        preserveLanguages: true,
        settings: { ...original, logging: { level } },
      });
    }
  });

  it("publishes no notice for a successful settings save", async () => {
    const { controller } = createController(vi.fn().mockResolvedValue(undefined));
    await controller.initialize();
    controller.setScreen("settings");
    await controller.setLogLevel("off");
    expect(controller.current()).toMatchObject({ settingsSave: { kind: "idle" }, notice: null });
    controller.dispose();
  });

  it("stops the session in place when translation is exited from the overlay", async () => {
    const invoke = vi.fn(async (command: string) =>
      ["get_engine_status", "refresh_engine_status", "make_engine_ready"].includes(command)
        ? { phase: "ready" }
        : undefined,
    );
    const { controller, listeners } = createController(invoke as TauriBridgeApi["invoke"]);
    await controller.initialize();
    await controller.start();
    expect(controller.current().running).toBe(true);
    controller.setScreen("settings");

    listeners.get("translation-exited")?.({ payload: { returnHome: false } });

    expect(controller.current()).toMatchObject({
      screen: "settings",
      running: false,
      busy: "idle",
      captureWarning: null,
      notice: "Translation stopped",
    });
    controller.dispose();
  });

  it.each([
    ["language", (controller: AppController) => controller.setLanguage("source", "ja-JP")],
    [
      "recognition preset",
      (controller: AppController) => controller.setRecognitionPreset("accurate"),
    ],
    ["continuity", (controller: AppController) => controller.setNames({ keepNames: true })],
    [
      "translate all OCR text",
      (controller: AppController) => controller.setTranslateAllOcrText(true),
    ],
    [
      "preference",
      (controller: AppController) => controller.updatePreference("minimizeToTray", false),
    ],
  ])("surfaces %s save failures without rejecting the update", async (_name, update) => {
    const invoke = vi.fn().mockRejectedValue(new Error("settings unavailable"));
    const { controller, snapshots } = createController(invoke);

    await expect(update(controller)).resolves.toBeUndefined();

    expect(snapshots.at(-1)?.settingsSave).toMatchObject({
      kind: "error",
      message: "settings unavailable",
    });
    expect(invoke).toHaveBeenCalledWith("save_settings", expect.anything());
  });

  it("defaults the engine to automatic acceleration and persists CPU only", async () => {
    const invoke = vi.fn().mockResolvedValue(undefined);
    const { controller, snapshots } = createController(invoke);

    expect(controller.current().settings.translation.localEngine.cpuOnly).toBe(false);

    await controller.setRecognition({ cpuOnly: true });

    expect(snapshots.at(-1)?.settings.translation.localEngine.cpuOnly).toBe(true);
    expect(invoke).toHaveBeenCalledWith("save_settings", {
      preserveLanguages: true,
      settings: expect.objectContaining({
        translation: expect.objectContaining({
          localEngine: expect.objectContaining({ cpuOnly: true }),
        }),
      }),
    });
  });

  it("defaults to the subtitle-aware gate and persists a change to it", async () => {
    const invoke = vi.fn().mockResolvedValue(undefined);
    const { controller, snapshots } = createController(invoke);

    expect(controller.current().settings.translation.translateAllOcrText).toBe(false);

    await controller.setTranslateAllOcrText(true);

    expect(snapshots.at(-1)?.settings.translation.translateAllOcrText).toBe(true);
    expect(invoke).toHaveBeenCalledWith("save_settings", {
      preserveLanguages: true,
      settings: expect.objectContaining({
        translation: expect.objectContaining({ translateAllOcrText: true }),
      }),
    });
  });

  // Settings written before the toggle existed carry no key for it, and an
  // upgrade must not turn general-text translation on for them.
  it("reads a stored settings object without the toggle as off", async () => {
    const invoke = vi.fn(async (command: string) =>
      command === "get_settings" ? { translation: { keepNames: false } } : undefined,
    );
    const { controller, snapshots } = createController(invoke as TauriBridgeApi["invoke"]);

    await controller.initialize();

    expect(snapshots.at(-1)?.settings.translation.translateAllOcrText).toBe(false);
    expect(snapshots.at(-1)?.settings.translation.keepNames).toBe(false);
    controller.dispose();
  });

  it("surfaces appearance save failures without rejecting the update", async () => {
    vi.useFakeTimers();
    const invoke = vi.fn().mockResolvedValue(undefined);
    const { controller, snapshots } = createController(invoke);
    invoke.mockRejectedValueOnce(new Error("appearance unavailable"));

    await expect(controller.updateOverlay({ fontSize: 40 })).resolves.toBeUndefined();
    expect(controller.current().settingsSave).toEqual({ kind: "saving" });
    await vi.advanceTimersByTimeAsync(250);

    expect(snapshots.at(-1)?.settingsSave).toMatchObject({
      kind: "error",
      message: "appearance unavailable",
    });
    controller.dispose();
  });

  it("keeps an appearance edit unsaved while its debounced write is pending", async () => {
    vi.useFakeTimers();
    let finishFirst!: () => void;
    const firstWrite = new Promise<void>((resolve) => {
      finishFirst = resolve;
    });
    const invoke = vi.fn().mockReturnValueOnce(firstWrite).mockResolvedValue(undefined);
    const { controller } = createController(invoke);

    const first = controller.setNames({ keepNames: false });
    await Promise.resolve();
    await controller.updateOverlay({ fontSize: 40 });
    finishFirst();
    await first;

    expect(controller.current().settingsSave).toEqual({ kind: "saving" });
    expect(invoke).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(250);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke.mock.calls.at(-1)?.[1]?.settings.overlay.fontSize).toBe(40);
    expect(controller.current().settingsSave).toEqual({ kind: "idle" });
    controller.dispose();
  });

  it("keeps a required start save failure visible and explicit", async () => {
    const invoke = vi.fn(async (command: string) => {
      if (command === "save_settings") throw new Error("settings unavailable");
      return undefined;
    });
    const { controller, snapshots } = createController(invoke as TauriBridgeApi["invoke"]);

    await controller.initialize();
    invoke.mockClear();
    await expect(controller.start()).resolves.toBeUndefined();

    expect(snapshots.at(-1)).toMatchObject({
      busy: "idle",
      error: "settings unavailable",
      running: false,
    });
    expect(invoke).toHaveBeenCalledWith("save_settings", expect.anything());
    expect(invoke).not.toHaveBeenCalledWith("start_translation");
  });

  it("starts with the settings on screen when only their file cannot be written", async () => {
    const error = "SETTINGS_NOT_SAVED: Failed to replace config.json";
    const invoke = vi.fn(async (command: string) => {
      if (command === "save_settings") throw error;
      if (["get_engine_status", "refresh_engine_status"].includes(command))
        return { phase: "ready" };
      return undefined;
    });
    const { controller } = createController(invoke as TauriBridgeApi["invoke"]);
    await controller.initialize();
    await controller.setNames({ keepNames: false });
    invoke.mockClear();

    await controller.start();

    expect(controller.current()).toMatchObject({
      running: true,
      busy: "idle",
      error: null,
      settingsSave: {
        kind: "error",
        names: ["Keep names consistent", "Subtitle area"],
        inUse: true,
      },
    });
    expect(invoke.mock.calls.map(([command]) => command)).toEqual(
      expect.arrayContaining(["save_settings", "start_translation"]),
    );
    controller.dispose();
  });

  it.each([
    ["Select area", (controller: AppController) => controller.selectRegion()],
    ["Save and exit after Start", (controller: AppController) => controller.start()],
  ])("saves an area that is confirmed without a start, and names it: %s", async (_name, select) => {
    const region = { x: 10, y: 800, width: 1200, height: 120 };
    const invoke = vi.fn(async (command: string, args?: { requestId: string }) => {
      if (command === "request_area_selection") return { requestId: args!.requestId, region };
      if (command === "save_settings") throw "SETTINGS_NOT_SAVED: disk full";
      return undefined;
    });
    const { controller } = createController(invoke as TauriBridgeApi["invoke"]);
    await controller.initialize();
    await select(controller);
    await vi.waitFor(() =>
      expect(controller.current().settingsSave).toMatchObject({ names: ["Subtitle area"] }),
    );
    controller.dispose();
  });

  it("prewarms only after explicit area confirmation", async () => {
    const region = { x: 10, y: 800, width: 1200, height: 120 };
    let confirm!: (value: unknown) => void;
    const selection = new Promise((resolve) => (confirm = resolve));
    const invoke = vi.fn(async (command: string) => {
      if (command === "get_engine_status") return { phase: "notRunning" };
      if (command === "get_capture_region") return region;
      if (command === "is_translation_running") return false;
      if (command === "request_area_selection") return selection;
      if (command === "make_engine_ready") return { phase: "ready" };
      return undefined;
    });
    const { controller } = createController(invoke as TauriBridgeApi["invoke"], undefined, false);
    await controller.initialize();
    const selecting = controller.selectRegion();
    expect(invoke).not.toHaveBeenCalledWith("make_engine_ready");
    const args = (invoke.mock.calls as Array<[string, { requestId: string }?]>).find(
      ([command]) => command === "request_area_selection",
    )?.[1] as { requestId: string };
    confirm({ requestId: args.requestId, region });
    await selecting;
    expect(invoke).toHaveBeenCalledWith("make_engine_ready");
    expect(controller.current()).toMatchObject({ busy: "idle", running: false, region });
    expect(invoke).not.toHaveBeenCalledWith("start_translation");
    controller.dispose();
  });

  it.each(["browser", "running", "saving"])("skips area prewarming while %s", async (state) => {
    const invoke = vi.fn(async (command: string) => {
      if (command === "get_engine_status") return { phase: "notRunning" };
      if (command === "is_translation_running") return state === "running";
      if (command === "save_settings") return new Promise(() => {});
      if (command === "stop_translation") throw new Error("Stop failed");
      return undefined;
    });
    const { controller } = createController(
      invoke as TauriBridgeApi["invoke"],
      undefined,
      state === "browser",
    );
    await controller.initialize();
    if (state === "saving") void controller.setRecognition({ cpuOnly: true });
    await controller.selectRegion();
    expect(invoke).not.toHaveBeenCalledWith("make_engine_ready");
    controller.dispose();
  });

  it.each(["ready", "failed", "immediate start"])(
    "preserves Home Start across selector focus refresh and %s prewarm",
    async (outcome) => {
      vi.useFakeTimers();
      const region = { x: 10, y: 800, width: 1200, height: 120 };
      let finish!: (value: { phase: string }) => void;
      let fail!: (error: Error) => void;
      let phase = "notRunning";
      let preparations = 0;
      const pending = new Promise<{ phase: string }>((resolve, reject) => {
        finish = resolve;
        fail = reject;
      });
      const invoke = vi.fn(async (command: string) => {
        if (command === "get_engine_status" || command === "refresh_engine_status")
          return { phase };
        if (command === "get_capture_region") return region;
        if (command === "is_translation_running") return false;
        if (command === "make_engine_ready") {
          phase = "busy";
          try {
            const result = ++preparations === 1 ? await pending : { phase: "ready" };
            phase = result.phase;
            return result;
          } catch (error) {
            phase = "notRunning";
            throw error;
          }
        }
        return undefined;
      });
      const { controller } = createController(invoke as TauriBridgeApi["invoke"], undefined, false);
      Object.assign(window, { OcrLanguageTags: { isOcrLanguageAvailable: () => true } });
      try {
        await controller.initialize();
        await controller.selectRegion();
        await controller.refresh(); // The main window regains focus when the selector closes.
        expect(deriveHomePresentation(controller.current())).toMatchObject({
          action: "start",
          actionDisabled: false,
        });
        const start = outcome === "immediate start" ? controller.start() : null;
        if (outcome === "failed") fail(new Error("Model failed to load"));
        else finish({ phase: "ready" });
        await vi.advanceTimersByTimeAsync(0);
        if (!start) {
          expect(deriveHomePresentation(controller.current())).toMatchObject({
            action: "start",
            actionDisabled: false,
          });
          expect(controller.current().error).toBe(
            outcome === "failed" ? "Model failed to load" : null,
          );
          expect(controller.current().engine?.phase).toBe(
            outcome === "failed" ? "notRunning" : "ready",
          );
        }
        await (start ?? controller.start());
        expect(controller.current()).toMatchObject({ running: true, error: null });
        expect(preparations).toBe(outcome === "failed" ? 2 : 1);
      } finally {
        controller.dispose();
      }
    },
  );

  // Restored regions do not load the engine at launch.
  it("readies a stopped engine before starting translation", async () => {
    const invoke = vi.fn(async (command: string) => {
      if (command === "refresh_engine_status") return { phase: "notRunning" };
      if (command === "make_engine_ready") return { phase: "ready" };
      return undefined;
    });
    const { controller, snapshots } = createController(invoke as TauriBridgeApi["invoke"]);

    await controller.initialize();
    invoke.mockClear();
    await controller.start();

    expect(invoke.mock.calls.map(([command]) => command)).toEqual([
      "request_area_selection",
      "save_settings",
      "refresh_engine_status",
      "make_engine_ready",
      "start_translation",
    ]);
    expect(snapshots.at(-1)).toMatchObject({
      busy: "idle",
      engine: { phase: "ready" },
      running: true,
    });
  });

  it("opens onboarding on the first real Tauri launch", async () => {
    const invoke = vi.fn().mockResolvedValue(undefined);
    const { controller } = createController(invoke, undefined, false);

    await controller.initialize();

    expect(invoke).toHaveBeenCalledWith("open_engine_wizard");
  });

  it("does not auto-open onboarding in browser mode", async () => {
    const invoke = vi.fn().mockResolvedValue(undefined);
    const { controller } = createController(invoke);

    await controller.initialize();

    expect(invoke).not.toHaveBeenCalledWith("open_engine_wizard");
  });

  it.each([
    ["browser mode", true, "backendUnavailable"],
    ["Tauri", false, "unknown"],
  ])("marks an unanswered engine status in %s as %s", async (_mode, browser, phase) => {
    const invoke = vi.fn().mockRejectedValue(new Error("Failed to fetch"));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { controller } = createController(invoke, undefined, browser);

    await controller.initialize();

    expect(controller.current().engine).toEqual({ phase });
    controller.dispose();
  });

  it.each([
    ["browser mode", true, "backendUnavailable"],
    ["Tauri", false, "ready"],
  ])("handles a lost engine status after startup in %s", async (_mode, browser, phase) => {
    let online = true;
    const invoke = vi.fn(async (command: string) => {
      if (command === "get_engine_status") return { phase: "ready" };
      if (command === "refresh_engine_status") {
        if (!online) throw new Error("Failed to fetch");
        return { phase: "ready" };
      }
      return undefined;
    });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { controller } = createController(invoke as TauriBridgeApi["invoke"], undefined, browser);
    await controller.initialize();
    expect(controller.current().engine?.phase).toBe("ready");

    online = false;
    await controller.refresh();
    expect(controller.current().engine?.phase).toBe(phase);

    online = true;
    await controller.refresh();
    expect(controller.current().engine?.phase).toBe("ready");
    controller.dispose();
  });

  it.each([false, true])(
    "coalesces readiness and allows a fresh attempt after failure=%s",
    async (fail) => {
      let finish!: (value: unknown) => void;
      let reject!: (reason: Error) => void;
      let pending = new Promise((resolve, decline) => {
        finish = resolve;
        reject = decline;
      });
      const invoke = vi.fn(async (command: string) => {
        if (command === "refresh_engine_status") return { phase: "preparing" };
        if (command === "make_engine_ready") return pending;
        return undefined;
      });
      const { controller } = createController(invoke as TauriBridgeApi["invoke"], undefined, false);
      const refreshes = Promise.all([
        controller.refresh(),
        controller.refresh(),
        controller.refresh(),
      ]);
      await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("make_engine_ready"));
      const count = () => invoke.mock.calls.filter(([name]) => name === "make_engine_ready").length;
      const initialCount = count();
      if (fail) reject(new Error("readiness failed"));
      else finish({ phase: "ready" });
      await refreshes;
      expect(initialCount).toBe(1);
      expect(controller.current().engine?.phase).toBe(fail ? "error" : "ready");
      pending = Promise.resolve({ phase: "ready" });
      await controller.refresh();
      expect(count()).toBe(2);
      controller.dispose();
    },
  );

  it.each(["ready", "error", "notRunning"])(
    "rechecks busy until %s without preparation",
    async (phase) => {
      vi.useFakeTimers();
      let result = { phase: "busy" };
      const invoke = vi.fn(async (command: string) =>
        command === "refresh_engine_status" ? result : undefined,
      );
      const { controller } = createController(invoke as TauriBridgeApi["invoke"], undefined, false);
      await Promise.all([controller.refresh(), controller.refresh(), controller.refresh()]);
      expect(controller.current().engine?.phase).toBe("busy");
      result = { phase };
      await vi.advanceTimersByTimeAsync(1000);
      expect(controller.current().engine?.phase).toBe(phase);
      expect(invoke.mock.calls.filter(([name]) => name === "refresh_engine_status")).toHaveLength(
        4,
      );
      expect(invoke).not.toHaveBeenCalledWith("make_engine_ready");
      await vi.advanceTimersByTimeAsync(5000);
      expect(invoke.mock.calls.filter(([name]) => name === "refresh_engine_status")).toHaveLength(
        4,
      );
      controller.dispose();
    },
  );

  it("bounds busy rechecks and cancels the pending timer on dispose", async () => {
    vi.useFakeTimers();
    const invoke = vi.fn(async (command: string) =>
      command === "refresh_engine_status" ? { phase: "busy" } : undefined,
    );
    const { controller } = createController(invoke as TauriBridgeApi["invoke"], undefined, false);
    await controller.refresh();
    await vi.advanceTimersByTimeAsync(130000);
    expect(invoke.mock.calls.filter(([name]) => name === "refresh_engine_status")).toHaveLength(
      121,
    );
    controller.dispose();
    const second = createController(
      invoke as TauriBridgeApi["invoke"],
      undefined,
      false,
    ).controller;
    await second.refresh();
    second.dispose();
    await vi.advanceTimersByTimeAsync(5000);
    expect(invoke.mock.calls.filter(([name]) => name === "refresh_engine_status")).toHaveLength(
      122,
    );
  });

  it.each([false, true])("ignores a stale busy recheck after dispose=%s", async (disposed) => {
    vi.useFakeTimers();
    let finish!: (engine: unknown) => void;
    const pending = new Promise((resolve) => {
      finish = resolve;
    });
    let calls = 0;
    const invoke = vi.fn(async (command: string) => {
      if (command !== "refresh_engine_status") return undefined;
      if (++calls === 1) return { phase: "busy" };
      if (calls === 2) return pending;
      return { phase: "error" };
    });
    const { controller, snapshots } = createController(
      invoke as TauriBridgeApi["invoke"],
      undefined,
      false,
    );
    await controller.refresh();
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(5000);
    expect(calls).toBe(2);
    if (disposed) controller.dispose();
    else await controller.refresh();
    const published = snapshots.length;
    finish({ phase: "ready" });
    await vi.advanceTimersByTimeAsync(0);
    expect(snapshots).toHaveLength(published);
    expect(controller.current().engine?.phase).toBe(disposed ? "busy" : "error");
    controller.dispose();
  });

  it("reports a failed busy recheck and blocks Start while installation is busy", async () => {
    vi.useFakeTimers();
    let fail = false;
    const invoke = vi.fn(async (command: string) => {
      if (command !== "refresh_engine_status") return undefined;
      if (fail) throw new Error("status unavailable");
      return { phase: "busy" };
    });
    const { controller } = createController(invoke as TauriBridgeApi["invoke"], undefined, false);
    await controller.refresh();
    await controller.start();
    expect(controller.current().running).toBe(false);
    expect(invoke).not.toHaveBeenCalledWith("start_translation");
    expect(invoke).not.toHaveBeenCalledWith("make_engine_ready");
    fail = true;
    await vi.advanceTimersByTimeAsync(1000);
    expect(controller.current()).toMatchObject({
      engine: { phase: "error" },
      error: "status unavailable",
    });
    controller.dispose();
  });

  it("ignores an older refresh that finishes after a newer status", async () => {
    let finish!: (engine: unknown) => void;
    const pending = new Promise((resolve) => {
      finish = resolve;
    });
    let calls = 0;
    const invoke = vi.fn(async (command: string) =>
      command === "refresh_engine_status"
        ? ++calls === 1
          ? pending
          : { phase: "error" }
        : undefined,
    );
    const { controller } = createController(invoke as TauriBridgeApi["invoke"], undefined, false);
    const first = controller.refresh();
    await controller.refresh();
    finish({ phase: "preparing" });
    await first;
    expect(controller.current().engine?.phase).toBe("error");
    expect(invoke).not.toHaveBeenCalledWith("make_engine_ready");
    controller.dispose();
  });

  it.each([false, true])("ignores stale preparation success/failure=%s", async (fail) => {
    let finish!: (engine: unknown) => void;
    let reject!: (error: Error) => void;
    const pending = new Promise((resolve, decline) => {
      finish = resolve;
      reject = decline;
    });
    let phase = "preparing";
    const invoke = vi.fn(async (command: string) => {
      if (command === "refresh_engine_status") return { phase };
      if (command === "make_engine_ready") return pending;
      return undefined;
    });
    const { controller } = createController(invoke as TauriBridgeApi["invoke"], undefined, false);
    const first = controller.refresh();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("make_engine_ready"));
    phase = "error";
    await controller.refresh();
    if (fail) reject(new Error("old failure"));
    else finish({ phase: "ready" });
    await first;
    expect(controller.current()).toMatchObject({ engine: { phase: "error" }, error: null });
    controller.dispose();
  });

  it("does not prepare an engine whose status is busy", async () => {
    const invoke = vi.fn(async (command: string) =>
      command === "refresh_engine_status" ? { phase: "busy" } : undefined,
    );
    const { controller } = createController(invoke as TauriBridgeApi["invoke"], undefined, false);
    await controller.refresh();
    expect(invoke).not.toHaveBeenCalledWith("make_engine_ready");
    controller.dispose();
  });

  it("updates a preparing engine when background startup finishes", async () => {
    let ready!: (value: unknown) => void;
    const pending = new Promise((resolve) => {
      ready = resolve;
    });
    const invoke = vi.fn(async (command: string) => {
      if (command === "get_engine_status") return { phase: "preparing" };
      if (command === "make_engine_ready") return pending;
      return undefined;
    });
    const { controller } = createController(invoke as TauriBridgeApi["invoke"], undefined, false);
    const initialized = controller.initialize();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("make_engine_ready"));
    expect(controller.current().engine?.phase).toBe("preparing");
    ready({ phase: "ready" });
    await initialized;
    expect(controller.current().engine?.phase).toBe("ready");
    controller.dispose();
  });

  it("reports a real background startup failure instead of staying preparing", async () => {
    const invoke = vi.fn(async (command: string) => {
      if (command === "get_engine_status") return { phase: "preparing" };
      if (command === "make_engine_ready") throw new Error("Core readiness failed");
      return undefined;
    });
    const { controller } = createController(invoke as TauriBridgeApi["invoke"], undefined, false);
    await controller.initialize();
    expect(controller.current()).toMatchObject({
      engine: { phase: "error" },
      error: "Core readiness failed",
    });
    controller.dispose();
  });

  it("ignores a readiness response after the controller is disposed", async () => {
    let ready!: (value: unknown) => void;
    const pending = new Promise((resolve) => {
      ready = resolve;
    });
    const invoke = vi.fn(async (command: string) => {
      if (command === "get_engine_status") return { phase: "preparing" };
      if (command === "make_engine_ready") return pending;
      return undefined;
    });
    const { controller, snapshots } = createController(
      invoke as TauriBridgeApi["invoke"],
      undefined,
      false,
    );
    const initialized = controller.initialize();
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("make_engine_ready"));
    controller.dispose();
    const count = snapshots.length;
    ready({ phase: "ready" });
    await initialized;
    expect(snapshots).toHaveLength(count);
  });

  it("quits initial setup without marking it complete when cancelled", async () => {
    const invoke = vi.fn().mockResolvedValue(undefined);
    const { controller, listeners, storage } = createController(invoke, undefined, false);

    await controller.initialize();
    listeners.get("engine-wizard-closed")?.({ payload: { modelDownloaded: false } });

    expect(storage.setItem).not.toHaveBeenCalledWith("meowcal.setupAcknowledged", "true");
    expect(invoke).toHaveBeenCalledWith("quit_initial_setup");
    controller.dispose();
  });

  it("shows the main window when initial setup completes", async () => {
    const invoke = vi.fn().mockResolvedValue(undefined);
    const { controller, listeners, storage } = createController(invoke, undefined, false);
    await controller.initialize();
    listeners.get("engine-wizard-closed")?.({ payload: { modelDownloaded: true } });
    expect(storage.setItem).toHaveBeenCalledWith("meowcal.setupAcknowledged", "true");
    expect(invoke).toHaveBeenCalledWith("show_main_after_setup");
    controller.dispose();
  });

  it("routes a completed Setup Privacy request without routing a cancelled Setup", async () => {
    const invoke = vi.fn().mockResolvedValue(undefined);
    const privacy = vi.fn();
    const { controller, listeners } = createController(
      invoke,
      undefined,
      false,
      undefined,
      undefined,
      privacy,
    );
    await controller.initialize();
    listeners.get("engine-wizard-closed")?.({
      payload: { modelDownloaded: false, openPrivacy: true },
    });
    expect(privacy).not.toHaveBeenCalled();
    listeners.get("engine-wizard-closed")?.({
      payload: { modelDownloaded: true, openPrivacy: true },
    });
    expect(privacy).toHaveBeenCalledTimes(1);
    controller.dispose();
  });

  it("shows the existing-engine completion screen before opening the app", async () => {
    const invoke = vi.fn(async (command: string) => {
      if (command === "get_engine_status") return { phase: "notRunning" };
      if (command === "get_settings") return { translation: { localEngine: { model: "HY-MT" } } };
      return undefined;
    });
    const { controller, storage } = createController(
      invoke as TauriBridgeApi["invoke"],
      undefined,
      false,
    );
    await controller.initialize();
    expect(invoke).toHaveBeenCalledWith("open_engine_wizard", { existing: true });
    expect(invoke).not.toHaveBeenCalledWith("show_main_after_setup");
    expect(storage.setItem).not.toHaveBeenCalledWith("meowcal.setupAcknowledged", "true");
    controller.dispose();
  });

  it("still asks for model terms when only unregistered local assets exist", async () => {
    const invoke = vi.fn(async (command: string) =>
      command === "get_engine_status" ? { phase: "notRunning" } : undefined,
    );
    const { controller } = createController(invoke as TauriBridgeApi["invoke"], undefined, false);
    await controller.initialize();
    expect(invoke).toHaveBeenCalledWith("open_engine_wizard");
    expect(invoke).not.toHaveBeenCalledWith("show_main_after_setup");
    controller.dispose();
  });

  it("does not reopen setup on a launch after it was closed", async () => {
    const invoke = vi.fn().mockResolvedValue(undefined);
    const { controller, storage } = createController(invoke, undefined, false);
    storage.getItem.mockReturnValue("true" as unknown as null);

    await controller.initialize();

    expect(invoke).not.toHaveBeenCalledWith("open_engine_wizard");
    controller.dispose();
  });

  it("clears a notice after a few seconds but keeps an error until it is dismissed", async () => {
    vi.useFakeTimers();
    const invoke = vi.fn().mockResolvedValue(undefined);
    const { controller } = createController(invoke);

    await controller.stop();
    expect(controller.current().notice).toBe("Translation stopped");
    await vi.advanceTimersByTimeAsync(4000);
    expect(controller.current().notice).toBeNull();

    invoke.mockRejectedValueOnce(new Error("stop failed"));
    await controller.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(controller.current().error).toBe("stop failed");

    controller.dismissMessage();
    expect(controller.current()).toMatchObject({ error: null, notice: null });
    controller.dispose();
  });

  it("shows a calibration failure that a failed start had covered", () => {
    const { controller } = createController(vi.fn().mockResolvedValue(undefined));
    controller.publish({
      busy: "idle",
      startFailure: { message: "initFailed", source: "ja-JP", areas: "drawn" },
      automaticFailure: "calibrate",
    });
    expect(controller.current().error).toBe("initFailed");

    controller.dismissMessage();
    expect(controller.current()).toMatchObject({ error: null, automaticFailure: "calibrate" });
    expect(controller.current().startFailure).toBeUndefined();

    controller.dismissMessage();
    expect(controller.current().automaticFailure).toBeUndefined();
    controller.dispose();
  });

  it("does not let an earlier notice's timer clear a newer notice early", async () => {
    vi.useFakeTimers();
    const invoke = vi.fn().mockResolvedValue(undefined);
    const { controller } = createController(invoke);

    await controller.stop();
    await vi.advanceTimersByTimeAsync(3000);
    await controller.stop();
    await vi.advanceTimersByTimeAsync(3000);

    expect(controller.current().notice).toBe("Translation stopped");
    controller.dispose();
  });

  it("keeps a capture error reported while away when the window regains focus", async () => {
    const invoke = vi.fn().mockResolvedValue(undefined);
    const { controller, listeners } = createController(invoke);
    await controller.initialize();

    listeners.get("capture-status")?.({
      payload: { isError: true, message: "Capture failed: lost" },
    });
    await controller.refresh();

    expect(controller.current().error).toBe("Capture failed: lost");
    controller.dispose();
  });

  // Fallback reports arrive while the user watches the video, so a timed
  // notice would expire unseen.
  it("keeps a non-fatal capture report for the session until the next start", async () => {
    const invoke = vi.fn(async (command: string) =>
      command === "refresh_engine_status" ? { phase: "ready" } : undefined,
    );
    const { controller, listeners } = createController(invoke as TauriBridgeApi["invoke"]);
    await controller.initialize();

    listeners.get("capture-status")?.({
      payload: { isError: false, usingFallback: true, message: "Using GDI fallback" },
    });
    expect(controller.current()).toMatchObject({
      captureWarning: "Using GDI fallback",
      error: null,
    });

    await controller.start();
    expect(controller.current()).toMatchObject({ captureWarning: null, running: true });
    controller.dispose();
  });

  it("takes appearance saved by the overlay menu back when the window regains focus", async () => {
    const invoke = vi.fn(async (command: string) =>
      command === "get_settings" ? { overlay: { fontSize: 36, lightBackground: true } } : undefined,
    );
    const { controller } = createController(invoke as TauriBridgeApi["invoke"]);

    await controller.refresh();

    expect(controller.current().settings.overlay).toMatchObject({
      fontSize: 36,
      lightBackground: true,
    });
  });

  it("preserves a saved appearance edit when an earlier focus refresh finishes", async () => {
    vi.useFakeTimers();
    let finishRead!: (settings: unknown) => void;
    const reading = new Promise((resolve) => (finishRead = resolve));
    const invoke = vi.fn(async (command: string) =>
      command === "get_settings" ? reading : undefined,
    );
    const { controller } = createController(invoke as TauriBridgeApi["invoke"]);
    const refresh = controller.refresh();
    await controller.updateOverlay({ fontSize: 40 });
    await vi.advanceTimersByTimeAsync(250);
    expect(controller.current().settingsSave.kind).toBe("idle");
    finishRead({ overlay: { fontSize: 28 } });
    await refresh;
    expect(controller.current().settings.overlay.fontSize).toBe(40);
    controller.dispose();
  });

  it("keeps an unsaved appearance edit from this window over the stored one", async () => {
    vi.useFakeTimers();
    const invoke = vi.fn(async (command: string) =>
      command === "get_settings" ? { overlay: { fontSize: 36 } } : undefined,
    );
    const { controller } = createController(invoke as TauriBridgeApi["invoke"]);

    await controller.updateOverlay({ fontSize: 40 });
    await controller.refresh();

    expect(controller.current().settings.overlay.fontSize).toBe(40);
    controller.dispose();
  });

  // Diagnostics could be switched on from the overlay's own menu before they
  // moved under Developer options, and they show raw recognition text.
  it("turns persisted overlay diagnostics off at startup outside developer mode", async () => {
    const emit = vi.fn().mockResolvedValue(undefined);
    const invoke = vi.fn(async (command: string) =>
      command === "get_settings" ? { overlay: { showDiagnostics: true } } : undefined,
    );
    const { controller } = createController(invoke as TauriBridgeApi["invoke"], emit);

    await controller.initialize();

    expect(controller.current().settings.overlay.showDiagnostics).toBe(false);
    expect(emit).toHaveBeenCalledWith(
      "overlay-settings-updated",
      expect.objectContaining({ showDiagnostics: false }),
    );
    controller.dispose();
  });

  it("keeps persisted overlay diagnostics in developer mode", async () => {
    const emit = vi.fn().mockResolvedValue(undefined);
    const invoke = vi.fn(async (command: string) =>
      command === "get_settings" ? { overlay: { showDiagnostics: true } } : undefined,
    );
    const { controller } = createController(invoke as TauriBridgeApi["invoke"], emit);
    controller.setDeveloperMode(true);

    await controller.initialize();

    expect(controller.current().settings.overlay.showDiagnostics).toBe(true);
    expect(emit).not.toHaveBeenCalled();
    controller.dispose();
  });

  it("turns overlay diagnostics off with developer mode", async () => {
    const emit = vi.fn().mockResolvedValue(undefined);
    const invoke = vi.fn().mockResolvedValue(undefined);
    const { controller } = createController(invoke, emit);

    await controller.updateOverlay({ showDiagnostics: true });
    controller.setDeveloperMode(false);

    expect(emit).toHaveBeenLastCalledWith(
      "overlay-settings-updated",
      expect.objectContaining({ showDiagnostics: false }),
    );
    controller.dispose();
  });

  it("uses current settings and a curated source for settings test translation", async () => {
    const invoke = vi.fn(async (command: string) =>
      command === "refresh_engine_status" ? { phase: "ready" } : { translatedText: "sample" },
    );
    const { controller } = createController(invoke as TauriBridgeApi["invoke"]);
    vi.spyOn(Math, "random").mockReturnValue(0);

    await controller.setLanguage("source", "ja-JP");
    await controller.setLanguage("target", "fr-FR");
    await controller.testTranslation();

    expect(invoke).toHaveBeenCalledWith("wizard_test_translation", {
      sourceText: "時計塔の話は後だ、まずドアを閉めろ。",
      sourceLanguage: "ja-JP",
      targetLanguage: "fr-FR",
    });
  });

  // Core rejects a completion until the engine is ready, and launch does not load it.
  it("readies a stopped engine before the settings sample translation", async () => {
    const invoke = vi.fn(async (command: string) => {
      if (command === "refresh_engine_status") return { phase: "notRunning" };
      if (command === "make_engine_ready") return { phase: "ready" };
      if (command === "wizard_test_translation") return { translatedText: "sample", latencyMs: 12 };
      return undefined;
    });
    const { controller, snapshots } = createController(invoke as TauriBridgeApi["invoke"]);

    await controller.testTranslation();

    expect(invoke.mock.calls.map(([command]) => command)).toEqual([
      "refresh_engine_status",
      "make_engine_ready",
      "wizard_test_translation",
    ]);
    expect(snapshots.at(-1)).toMatchObject({
      busy: "idle",
      engine: { phase: "ready" },
      notice: "Sample passed{latency}",
      noticeParameters: { latency: " · 12 ms" },
    });
  });
});

describe("AppController automatic update checks", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("checks once per day while hidden, including the first tick after sleep", async () => {
    const day = 86_400_000;
    let now = day;
    const check = vi.fn().mockResolvedValue(null);
    const { controller, listeners, storage } = createController(
      vi.fn().mockResolvedValue(undefined),
      undefined,
      false,
      { currentVersion: async () => "1.0.0", check, restart: vi.fn() },
      () => now,
    );
    storage.getItem.mockReturnValue("true");
    await controller.initialize();
    await vi.advanceTimersByTimeAsync(2000);
    expect(check).toHaveBeenCalledOnce();
    vi.stubGlobal("document", { hidden: true, visibilityState: "hidden" });
    controller.publish({ running: true });
    const tick = () => listeners.get("update-check-tick")?.({ payload: null });
    now += day - 1;
    await tick();
    expect(check).toHaveBeenCalledOnce();
    now++;
    await Promise.all([tick(), tick()]);
    expect(check).toHaveBeenCalledTimes(2);
    now += 3 * day;
    await tick();
    await tick();
    expect(check).toHaveBeenCalledTimes(3);
    expect(controller.current().running).toBe(true);
    controller.dispose();
    expect(listeners.has("update-check-tick")).toBe(false);
  });

  it("waits a day after an offline check and stops when disabled", async () => {
    const check = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValue(null);
    const { controller, listeners, storage } = createController(
      vi.fn(async (cmd) => (cmd === "get_settings" ? {} : undefined) as never),
      undefined,
      false,
      { currentVersion: async () => "1.0.0", check, restart: vi.fn() },
    );
    storage.getItem.mockReturnValue("true");
    await controller.initialize();
    await vi.advanceTimersByTimeAsync(2000);
    const tick = () => listeners.get("update-check-tick")?.({ payload: null });
    await tick();
    expect(check).toHaveBeenCalledOnce();
    vi.setSystemTime(Date.now() + 86_400_000);
    await tick();
    expect(check).toHaveBeenCalledTimes(2);
    await controller.updatePreference("autoCheckUpdates", false);
    vi.setSystemTime(Date.now() + 86_400_000);
    await tick();
    expect(check).toHaveBeenCalledTimes(2);
    expect(controller.current().update.kind).toBe("upToDate");
    controller.dispose();
  });

  it("schedules an automatic update check 2 seconds after real desktop launch", async () => {
    const check = vi.fn().mockResolvedValue(null);
    const invoke = vi.fn().mockResolvedValue(undefined);
    const updates = {
      currentVersion: vi.fn().mockResolvedValue("0.6.9"),
      check,
      restart: vi.fn(),
    };
    const now = 1_700_000_000_000;
    const { controller, snapshots, storage } = createController(
      invoke,
      undefined,
      false,
      updates,
      () => now,
    );
    storage.getItem.mockReturnValue("true"); // onboarding already completed

    await controller.initialize();

    // UI initialization finishes immediately without waiting for check
    expect(snapshots.at(-1)?.busy).toBe("idle");
    expect(check).not.toHaveBeenCalled();

    // Advancing past 2000ms triggers the check
    await vi.advanceTimersByTimeAsync(2000);

    expect(check).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("record_automatic_update_check", { completedAtMs: now });
  });

  it("does not check automatically if autoCheckUpdates is false", async () => {
    const check = vi.fn().mockResolvedValue(null);
    const invoke: TauriBridgeApi["invoke"] = vi.fn(async (cmd) => {
      if (cmd === "get_settings") return { autoCheckUpdates: false } as never;
      return undefined as never;
    });
    const updates = {
      currentVersion: vi.fn().mockResolvedValue("0.6.9"),
      check,
      restart: vi.fn(),
    };
    const { controller, storage } = createController(invoke, undefined, false, updates);
    storage.getItem.mockReturnValue("true");

    await controller.initialize();
    await vi.advanceTimersByTimeAsync(3000);

    expect(check).not.toHaveBeenCalled();
  });

  it("does not check automatically if last check was less than 24h ago", async () => {
    const check = vi.fn().mockResolvedValue(null);
    const now = 1_700_000_000_000;
    const invoke: TauriBridgeApi["invoke"] = vi.fn(async (cmd) => {
      if (cmd === "get_settings") return { lastUpdateCheckTimeMs: now - 3600 * 1000 } as never;
      return undefined as never;
    });
    const updates = {
      currentVersion: vi.fn().mockResolvedValue("0.6.9"),
      check,
      restart: vi.fn(),
    };
    const { controller, storage } = createController(invoke, undefined, false, updates, () => now);
    storage.getItem.mockReturnValue("true");

    await controller.initialize();
    await vi.advanceTimersByTimeAsync(3000);

    expect(check).not.toHaveBeenCalled();
  });

  it("checks automatically after 24h has elapsed", async () => {
    const check = vi.fn().mockResolvedValue(null);
    const now = 1_700_000_000_000;
    const invoke: TauriBridgeApi["invoke"] = vi.fn(async (cmd) => {
      if (cmd === "get_settings") return { lastUpdateCheckTimeMs: now - 25 * 3600 * 1000 } as never;
      return undefined as never;
    });
    const updates = {
      currentVersion: vi.fn().mockResolvedValue("0.6.9"),
      check,
      restart: vi.fn(),
    };
    const { controller, storage } = createController(invoke, undefined, false, updates, () => now);
    storage.getItem.mockReturnValue("true");

    await controller.initialize();
    await vi.advanceTimersByTimeAsync(2000);

    expect(check).toHaveBeenCalledTimes(1);
  });

  it("allows manual check even when autoCheckUpdates is disabled", async () => {
    const check = vi.fn().mockResolvedValue(null);
    const invoke: TauriBridgeApi["invoke"] = vi.fn(async (cmd) => {
      if (cmd === "get_settings") return { autoCheckUpdates: false } as never;
      return undefined as never;
    });
    const updates = {
      currentVersion: vi.fn().mockResolvedValue("0.6.9"),
      check,
      restart: vi.fn(),
    };
    const { controller } = createController(invoke, undefined, false, updates);

    await controller.initialize();
    await controller.checkForUpdates();

    expect(check).toHaveBeenCalledTimes(1);
  });

  it("skips scheduling automatic check in browser mode", async () => {
    const check = vi.fn().mockResolvedValue(null);
    const invoke = vi.fn().mockResolvedValue(undefined);
    const updates = {
      currentVersion: vi.fn().mockResolvedValue("0.6.9"),
      check,
      restart: vi.fn(),
    };
    const { controller } = createController(invoke, undefined, true, updates);

    await controller.initialize();
    await vi.advanceTimersByTimeAsync(5000);

    expect(check).not.toHaveBeenCalled();
  });

  it("cancels pending automatic check timer on dispose", async () => {
    const check = vi.fn().mockResolvedValue(null);
    const invoke = vi.fn().mockResolvedValue(undefined);
    const updates = {
      currentVersion: vi.fn().mockResolvedValue("0.6.9"),
      check,
      restart: vi.fn(),
    };
    const { controller, storage } = createController(invoke, undefined, false, updates);
    storage.getItem.mockReturnValue("true");

    await controller.initialize();
    controller.dispose();
    await vi.advanceTimersByTimeAsync(5000);

    expect(check).not.toHaveBeenCalled();
  });

  it("switches the OCR engine and keeps it across quality presets", async () => {
    const invoke = vi.fn().mockResolvedValue(undefined);
    const { controller, snapshots } = createController(invoke);

    await controller.setRecognition({ engine: "windows" });
    await controller.setRecognitionPreset("accurate");

    const ocr = snapshots.at(-1)?.settings.translation.ocr;
    expect(ocr).toMatchObject({ engine: "windows", enableMultiPass: true });
    expect(invoke).toHaveBeenLastCalledWith("save_settings", {
      preserveLanguages: true,
      settings: expect.objectContaining({
        translation: expect.objectContaining({
          ocr: expect.objectContaining({ engine: "windows" }),
        }),
      }),
    });
  });

  it("updates autoCheckUpdates preference and persists settings", async () => {
    const invoke = vi.fn().mockResolvedValue(undefined);
    const { controller, snapshots } = createController(invoke);

    await controller.updatePreference("autoCheckUpdates", false);

    expect(snapshots.at(-1)?.settings.autoCheckUpdates).toBe(false);
    expect(invoke).toHaveBeenCalledWith("save_settings", {
      preserveLanguages: true,
      settings: expect.objectContaining({
        autoCheckUpdates: false,
      }),
    });
  });

  it("persists timestamp after automatic check when settings loaded successfully", async () => {
    const check = vi.fn().mockResolvedValue(null);
    const now = 1_700_000_000_000;
    const invoke: TauriBridgeApi["invoke"] = vi.fn(async (cmd) => {
      if (cmd === "get_settings") {
        return { sourceLanguage: "ja-JP", lastUpdateCheckTimeMs: null } as never;
      }
      return undefined as never;
    });
    const updates = {
      currentVersion: vi.fn().mockResolvedValue("0.6.9"),
      check,
      restart: vi.fn(),
    };
    const { controller, storage } = createController(invoke, undefined, false, updates, () => now);
    storage.getItem.mockReturnValue("true");

    await controller.initialize();
    await vi.advanceTimersByTimeAsync(2000);

    expect(check).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith("record_automatic_update_check", { completedAtMs: now });
    expect(invoke).not.toHaveBeenCalledWith("save_settings", expect.anything());
  });

  it("does not count a check that no source answered", async () => {
    const check = vi.fn().mockRejectedValueOnce(new Error("network")).mockResolvedValue(null);
    let now = 1_700_000_000_000;
    const last = now - 25 * 3600 * 1000;
    const invoke: TauriBridgeApi["invoke"] = vi.fn(async (cmd) => {
      if (cmd === "get_settings") return { lastUpdateCheckTimeMs: last } as never;
      return undefined as never;
    });
    const updates = {
      currentVersion: vi.fn().mockResolvedValue("0.6.9"),
      check,
      restart: vi.fn(),
    };
    const { controller, storage, snapshots, listeners } = createController(
      invoke,
      undefined,
      false,
      updates,
      () => now,
    );
    storage.getItem.mockReturnValue("true");

    await controller.initialize();
    await vi.advanceTimersByTimeAsync(2000);
    expect(check).toHaveBeenCalledTimes(1);
    expect(snapshots.at(-1)?.settings.lastUpdateCheckTimeMs).toBe(last);
    expect(invoke).not.toHaveBeenCalledWith("record_automatic_update_check", expect.anything());

    now += 60_000;
    listeners.get("update-check-tick")?.({ payload: null });
    await vi.advanceTimersByTimeAsync(0);
    expect(check).toHaveBeenCalledTimes(2);
    expect(invoke).toHaveBeenCalledWith("record_automatic_update_check", { completedAtMs: now });
  });

  it("suppresses background persistence on automatic check when get_settings failed", async () => {
    const check = vi.fn().mockResolvedValue(null);
    const now = 1_700_000_000_000;
    const invoke: TauriBridgeApi["invoke"] = vi.fn(async (cmd) => {
      if (cmd === "get_settings") throw new Error("database locked");
      return undefined as never;
    });
    const updates = {
      currentVersion: vi.fn().mockResolvedValue("0.6.9"),
      check,
      restart: vi.fn(),
    };
    const { controller, storage, snapshots } = createController(
      invoke,
      undefined,
      false,
      updates,
      () => now,
    );
    storage.getItem.mockReturnValue("true");

    await controller.initialize();
    await vi.advanceTimersByTimeAsync(2000);

    expect(check).toHaveBeenCalledTimes(1);
    expect(snapshots.at(-1)?.settings.lastUpdateCheckTimeMs).toBe(now);
    expect(invoke).not.toHaveBeenCalledWith("record_automatic_update_check", expect.anything());
    expect(invoke).not.toHaveBeenCalledWith("save_settings", expect.anything());
  });
});

describe("AppController progress messages", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("keeps the progress message for a slow sample translation until it finishes", async () => {
    const invoke = vi.fn(async (command: string) => {
      if (command === "refresh_engine_status") return { phase: "ready" };
      if (command === "wizard_test_translation") {
        await new Promise((resolve) => setTimeout(resolve, 9000));
        return { translatedText: "sample" };
      }
      return undefined;
    });
    const { controller } = createController(invoke as TauriBridgeApi["invoke"]);

    const running = controller.testTranslation();
    await vi.advanceTimersByTimeAsync(6000);

    expect(controller.current()).toMatchObject({
      busy: "saving",
      notice: "Running a private sample translation…",
    });

    await vi.advanceTimersByTimeAsync(3000);
    await running;

    expect(controller.current()).toMatchObject({ busy: "idle", notice: "Sample passed{latency}" });
    controller.dispose();
  });

  it("drops the progress message when the sample translation fails", async () => {
    const invoke = vi.fn(async (command: string) => {
      if (command === "refresh_engine_status") return { phase: "ready" };
      throw new Error("ENGINE_SAMPLE_TRANSLATION_FAILED");
    });
    const { controller } = createController(invoke as TauriBridgeApi["invoke"]);

    await controller.testTranslation();

    expect(controller.current()).toMatchObject({
      busy: "idle",
      notice: null,
      error: "ENGINE_SAMPLE_TRANSLATION_FAILED",
    });
    controller.dispose();
  });
});

describe("settings write recovery", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("keeps a failed edit explicitly unsaved and clears it after retry", async () => {
    const invoke = vi
      .fn()
      .mockRejectedValueOnce(new Error("disk full"))
      .mockResolvedValue(undefined);
    const { controller } = createController(invoke);
    await controller.setNames({ keepNames: false });
    expect(controller.current().settingsSave).toMatchObject({
      kind: "error",
      message: "disk full",
    });
    expect(controller.current().settings.translation.keepNames).toBe(false);
    await controller.saveSettings();
    expect(controller.current().settingsSave).toEqual({ kind: "idle" });
    expect(controller.current().notice).toBeNull();
    expect(invoke.mock.calls.at(-1)?.[1]?.settings.translation.keepNames).toBe(false);
    controller.dispose();
  });

  it("writes rapid edits in order so an older request cannot overwrite the latest settings", async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const invoke = vi.fn().mockReturnValueOnce(pending).mockResolvedValue(undefined);
    const { controller } = createController(invoke);
    const first = controller.setNames({ keepNames: false });
    const second = controller.setRecognition({ cpuOnly: true });
    await Promise.resolve();
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(controller.current().settingsSave).toEqual({ kind: "saving" });
    release();
    await Promise.all([first, second]);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(invoke.mock.calls.at(-1)?.[1]?.settings.translation).toMatchObject({
      keepNames: false,
      localEngine: { cpuOnly: true },
    });
    expect(controller.current().settingsSave).toEqual({ kind: "idle" });
    controller.dispose();
  });
});

describe("AppController display-aware area confirmation", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("does not restore a persisted crop rejected by the current display context", async () => {
    const saved = { x: 10, y: 800, width: 1200, height: 120 };
    const invoke = vi.fn(async (command: string) => {
      if (command === "get_settings") return { lastCaptureRegion: saved };
      if (command === "get_capture_region") return null;
      if (command === "get_display_context") return { multipleDisplays: true, region: null };
      if (command === "get_engine_status") return { phase: "ready" };
      if (command === "is_translation_running") return false;
      return undefined;
    });
    const { controller } = createController(invoke as TauriBridgeApi["invoke"], undefined, false);
    await controller.initialize();
    expect(controller.current()).toMatchObject({ region: null });
    controller.dispose();
  });

  it("keeps display context events and disposal active alongside selection events", async () => {
    vi.useFakeTimers();
    const saved = { x: 10, y: 800, width: 1200, height: 120 };
    let displayRegion: typeof saved | null = saved;
    const invoke = vi.fn(async (command: string) => {
      if (command === "get_capture_region") return saved;
      if (command === "get_display_context")
        return { multipleDisplays: true, region: displayRegion };
      if (command === "get_engine_status") return { phase: "ready" };
      if (command === "is_translation_running") return false;
      return undefined;
    });
    const { controller, listeners } = createController(
      invoke as TauriBridgeApi["invoke"],
      undefined,
      false,
    );
    await controller.initialize();
    displayRegion = null;
    listeners.get("display-context-changed")?.({ payload: null });
    await vi.advanceTimersByTimeAsync(150);
    expect(controller.current()).toMatchObject({ region: null });
    listeners.get("display-context-changed")?.({ payload: null });
    const reads = invoke.mock.calls.filter(([command]) => command === "get_display_context").length;
    controller.dispose();
    await vi.advanceTimersByTimeAsync(150);
    expect(invoke.mock.calls.filter(([command]) => command === "get_display_context")).toHaveLength(
      reads,
    );
    expect(listeners.size).toBe(0);
  });
});
