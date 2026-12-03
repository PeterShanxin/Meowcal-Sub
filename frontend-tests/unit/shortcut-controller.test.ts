import { afterEach, describe, expect, it, vi } from "vitest";
import { ShortcutController } from "../../src/ui/shortcut-controller";
import { defaultSettings } from "../../src/ui/settings-defaults";
import type { UiSnapshot } from "../../src/ui/contracts";
import type { ShortcutStatus } from "../../src/ui/shortcut-settings";

const keys: ShortcutStatus = {
  config: { enabled: true, selectArea: "Alt+1", startSaved: "Alt+2" },
  active: true,
  error: null,
};

function setup() {
  const saved = { x: 10, y: 20, width: 150, height: 70 };
  let region: typeof saved | null = saved;
  let handler: (event: { payload: string }) => void = () => {};
  const stop = vi.fn();
  const start = vi.fn(async () => {});
  const invoke = vi.fn(async (command: string, _args?: unknown) => {
    if (command === "get_translation_shortcuts") return keys;
    if (command === "get_capture_region") return region;
    throw "SELECT_SHORTCUT_IN_USE";
  });
  const snapshot: UiSnapshot = {
    settingsRead: "ready",
    settingsSave: { kind: "idle" },
    screen: "home",
    busy: "idle",
    settings: structuredClone(defaultSettings),
    region: saved,
    multipleDisplays: true,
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
        listen: async (_: string, callback: typeof handler) => {
          handler = callback;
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
  });
  return {
    controller,
    snapshot,
    start,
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
  it("selects on the pointer display and reuses only an existing region", async () => {
    const app = setup();
    const stop = await app.controller.listen();
    app.trigger("select");
    expect(app.start).toHaveBeenLastCalledWith(false, true);
    app.trigger("continue");
    await vi.waitFor(() => expect(app.start).toHaveBeenLastCalledWith(true, true));
    expect(app.invoke).toHaveBeenCalledWith("get_capture_region", { useCursor: true });
    app.noSavedArea();
    app.trigger("continue");
    await vi.waitFor(() => expect(app.start).toHaveBeenLastCalledWith(false, true));
    stop();
    expect(app.stop).toHaveBeenCalledOnce();
  });

  it("does not steal attention from settings or start another active session", async () => {
    const app = setup();
    await app.controller.listen();
    app.snapshot.screen = "settings";
    app.trigger("select");
    app.snapshot.screen = "home";
    app.snapshot.running = true;
    app.trigger("select");
    app.trigger("unrelated");
    expect(app.start).not.toHaveBeenCalled();
  });

  it("restores the UI to the active bindings after a conflict", async () => {
    const app = setup();
    await app.controller.listen();
    await app.controller.save({ ...keys.config, selectArea: "Alt+8" });
    expect(app.snapshot).toMatchObject({
      shortcuts: keys,
      shortcutSaving: false,
      shortcutError: "SELECT_SHORTCUT_IN_USE",
    });
  });
});
