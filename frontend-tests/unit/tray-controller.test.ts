import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactiveController } from "lit";
import { TrayController } from "../../src/ui/tray-controller";
import { defaultSettings } from "../../src/ui/settings-defaults";
import type { UiSnapshot } from "../../src/ui/contracts";

const monitor = {
  deviceId: "screen-a",
  bounds: { x: 0, y: 0, width: 1600, height: 900 },
  scaleFactor: 1,
};

function setup() {
  let handler: (event: { payload: string }) => void = () => {};
  const unlisten = vi.fn();
  const invoke = vi.fn(async (command: string) =>
    command === "get_translation_shortcut_target" ? { monitor, hasSavedArea: true } : undefined,
  );
  const snapshot = {
    settingsRead: "ready",
    screen: "settings",
    busy: "idle",
    settings: structuredClone(defaultSettings),
    engine: { phase: "ready" },
    ocrLanguages: new Set(),
    running: false,
  } as unknown as UiSnapshot;
  const app = {
    current: () => snapshot,
    setScreen: vi.fn((screen: UiSnapshot["screen"]) => void (snapshot.screen = screen)),
    start: vi.fn(async () => {}),
    stop: vi.fn(async () => void (snapshot.running = false)),
  };
  vi.stubGlobal("window", {
    TauriBridge: {
      invoke,
      event: {
        listen: async (name: string, callback: typeof handler) => {
          expect(name).toBe("tray-request");
          handler = callback;
          return unlisten;
        },
      },
    },
  });
  const host = {
    addController: (added: ReactiveController) => added.hostConnected?.(),
    removeController() {},
    requestUpdate() {},
    updateComplete: Promise.resolve(true),
  };
  const controller = new TrayController(host, app);
  return {
    app,
    controller,
    invoke,
    snapshot,
    unlisten,
    trigger: (request: string) => handler({ payload: request }),
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("tray menu requests", () => {
  it("draws an area on the pointer's screen, even with finding on or Settings open", async () => {
    const { app, snapshot, trigger, invoke } = setup();
    snapshot.settings.findSubtitles = true;
    trigger("selectArea");
    await vi.waitFor(() => expect(app.start).toHaveBeenCalledWith("drawn", monitor));
    expect(app.stop).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalledWith("show_main_window");
  });

  it("replaces the area of a running session", async () => {
    const { app, snapshot, trigger } = setup();
    snapshot.running = true;
    trigger("selectArea");
    await vi.waitFor(() => expect(app.start).toHaveBeenCalledWith("drawn", monitor));
    expect(app.stop).toHaveBeenCalledOnce();
  });

  it("shows Home when a running session does not stop", async () => {
    const { app, snapshot, trigger, invoke } = setup();
    snapshot.running = true;
    app.stop.mockImplementation(async () => {});
    trigger("selectArea");
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("show_main_window"));
    expect(app.start).not.toHaveBeenCalled();
  });

  it("still opens the selector when the pointer's screen is unknown", async () => {
    const { app, invoke, trigger } = setup();
    invoke.mockRejectedValueOnce("DISPLAY_CHANGED");
    trigger("selectArea");
    await vi.waitFor(() => expect(app.start).toHaveBeenCalledWith("drawn", undefined));
  });

  it.each([
    ["the engine is missing", { engine: { phase: "notInstalled" } }],
    ["settings could not load", { settingsRead: "error" }],
    ["a session is starting", { busy: "warming" }],
  ])("shows Home when %s", async (_, patch) => {
    const { app, snapshot, trigger, invoke } = setup();
    Object.assign(snapshot, patch);
    trigger("selectArea");
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("show_main_window"));
    expect(app.setScreen).toHaveBeenCalledWith("home");
    expect(app.start).not.toHaveBeenCalled();
  });

  it("leaves an open selector alone", () => {
    const { app, snapshot, trigger, invoke } = setup();
    snapshot.busy = "selecting";
    trigger("selectArea");
    expect(invoke).not.toHaveBeenCalled();
    expect(app.setScreen).not.toHaveBeenCalled();
  });

  it("opens Settings, and stops listening with its host", async () => {
    const { app, controller, snapshot, trigger, unlisten } = setup();
    snapshot.screen = "home";
    trigger("settings");
    expect(app.setScreen).toHaveBeenCalledWith("settings");
    await Promise.resolve();
    controller.hostDisconnected();
    await vi.waitFor(() => expect(unlisten).toHaveBeenCalledOnce());
  });
});
