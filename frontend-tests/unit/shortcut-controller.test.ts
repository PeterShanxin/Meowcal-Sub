import { afterEach, describe, expect, it, vi } from "vitest";
import { ShortcutController } from "../../src/ui/shortcut-controller";
import { ListenerGroup } from "../../src/ui/listener-group";
import { defaultSettings } from "../../src/ui/settings-defaults";
import type { UiSnapshot } from "../../src/ui/contracts";
import type { ShortcutStatus } from "../../src/ui/shortcut-settings";

const monitor = {
  deviceId: "screen-a",
  bounds: { x: 0, y: 0, width: 1600, height: 900 },
  scaleFactor: 1,
};
const keys: ShortcutStatus = {
  config: { enabled: true, selectArea: "Alt+1", startSaved: "Alt+2" },
  selectActive: true,
  savedActive: true,
  selectError: null,
  savedError: null,
  error: null,
};

function setup() {
  const saved = { x: 10, y: 20, width: 150, height: 70 };
  let region: typeof saved | null = saved;
  let handler: (event: { payload: string }) => void = () => {};
  const stop = vi.fn();
  const start = vi.fn(async () => {});
  const stopSession = vi.fn(async () => {});
  const invoke = vi.fn(async (command: string, _args?: unknown) => {
    if (command === "get_translation_shortcuts") return keys;
    if (command === "get_translation_shortcut_target")
      return { monitor, hasSavedArea: region !== null };
    throw "SELECT_SHORTCUT_IN_USE";
  });
  const snapshot: UiSnapshot = {
    settingsRead: "ready",
    settingsSave: { kind: "idle" },
    screen: "home",
    busy: "idle",
    settings: structuredClone(defaultSettings),
    region: saved,
    engine: { phase: "ready" },
    ocrLanguages: new Set(),
    running: false,
    error: null,
    notice: null,
    captureWarning: null,
    developerMode: false,
    update: { kind: "idle" },
    appVersion: null,
  };
  vi.stubGlobal("window", {
    TauriBridge: {
      invoke,
      isBrowserMode: () => false,
      event: {
        listen: async (name: string, callback: typeof handler) => {
          if (name === "translation-shortcut-invoked") handler = callback;
          return stop;
        },
      },
    },
  });
  vi.stubGlobal("document", { hasFocus: () => true });
  const controller = new ShortcutController({
    current: () => snapshot,
    publish: (patch) => Object.assign(snapshot, patch),
    start,
    stop: stopSession,
  });
  return {
    group: new ListenerGroup(),
    controller,
    snapshot,
    start,
    stopSession,
    stop,
    invoke,
    trigger: (action: string) => handler({ payload: action }),
    noSavedArea: () => {
      region = null;
    },
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("global shortcut routing", () => {
  it("starts afresh from one shortcut and reuses the last areas from the other", async () => {
    const app = setup();
    await app.controller.listen(app.group);
    app.trigger("select");
    await vi.waitFor(() => expect(app.start).toHaveBeenLastCalledWith("drawn", monitor));
    expect(app.invoke).toHaveBeenCalledWith("get_translation_shortcut_target");
    app.trigger("continue");
    await vi.waitFor(() => expect(app.start).toHaveBeenLastCalledWith("last", monitor));
    // Finding subtitles changes what a fresh start does, and nothing else.
    app.snapshot.settings = { ...app.snapshot.settings, findSubtitles: true };
    app.trigger("select");
    await vi.waitFor(() => expect(app.start).toHaveBeenLastCalledWith("find", monitor));
    app.trigger("continue");
    await vi.waitFor(() => expect(app.start).toHaveBeenLastCalledWith("last", monitor));
    app.noSavedArea();
    app.trigger("continue");
    await vi.waitFor(() => expect(app.start).toHaveBeenLastCalledWith("find", monitor));
    app.snapshot.settings = { ...app.snapshot.settings, findSubtitles: false };
    app.trigger("continue");
    await vi.waitFor(() => expect(app.start).toHaveBeenLastCalledWith("drawn", monitor));
    app.group.dispose();
    expect(app.stop).toHaveBeenCalledTimes(2);
  });

  it("does not steal attention from settings or start another active session", async () => {
    const app = setup();
    await app.controller.listen(app.group);
    app.snapshot.screen = "settings";
    app.trigger("select");
    app.snapshot.screen = "home";
    app.snapshot.settingsRead = "error";
    app.trigger("select");
    app.snapshot.settingsRead = "ready";
    app.snapshot.running = true;
    app.trigger("select");
    app.trigger("unrelated");
    app.snapshot.running = false;
    app.trigger("focus");
    expect(app.start).not.toHaveBeenCalled();
  });

  it("ignores only the unavailable action", async () => {
    const app = setup();
    await app.controller.listen(app.group);
    app.snapshot.shortcuts = {
      ...keys,
      selectActive: false,
      selectError: "SELECT_SHORTCUT_IN_USE",
    };
    app.trigger("select");
    expect(app.invoke).not.toHaveBeenCalledWith("get_translation_shortcut_target");
    app.trigger("continue");
    await vi.waitFor(() => expect(app.start).toHaveBeenCalledWith("last", monitor));
    app.snapshot.shortcuts = { ...keys, savedActive: false, savedError: "SAVED_SHORTCUT_IN_USE" };
    app.snapshot.running = true;
    app.trigger("continue");
    expect(app.stopSession).not.toHaveBeenCalled();
  });

  it("stops a running session from the saved-area shortcut only", async () => {
    const app = setup();
    await app.controller.listen(app.group);
    app.snapshot.running = true;
    app.trigger("select");
    app.trigger("continue");
    await vi.waitFor(() => expect(app.stopSession).toHaveBeenCalledOnce());
    app.snapshot.busy = "stopping";
    app.trigger("continue");
    expect(app.stopSession).toHaveBeenCalledOnce();
    expect(app.start).not.toHaveBeenCalled();
    expect(app.invoke).not.toHaveBeenCalledWith("get_translation_shortcut_target");
  });

  it("ignores shortcut invocations already queued when Home closes", async () => {
    const app = setup();
    await app.controller.listen(app.group);
    app.group.dispose();
    app.trigger("continue");
    await Promise.resolve();
    expect(app.invoke).not.toHaveBeenCalledWith("get_translation_shortcut_target");
    expect(app.start).not.toHaveBeenCalled();
  });

  it("restores the UI to the active bindings after a conflict", async () => {
    const app = setup();
    await app.controller.listen(app.group);
    await app.controller.save({ ...keys.config, selectArea: "Alt+8" });
    expect(app.snapshot).toMatchObject({
      shortcuts: keys,
      shortcutSaving: false,
      shortcutError: {
        code: "SELECT_SHORTCUT_IN_USE",
        config: { ...keys.config, selectArea: "Alt+8" },
      },
    });
  });
});
