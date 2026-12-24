import type { ReactiveController, ReactiveControllerHost } from "lit";
import type { AppController } from "./app-controller";
import { deriveHomePresentation } from "./home-state";
import { ListenerGroup } from "./listener-group";
import type { ShortcutMonitor } from "./shortcut-controller";

type App = Pick<AppController, "current" | "setScreen" | "start" | "stop">;

/** Carries out the tray menu items that need Home: Select Area and Settings. */
export class TrayController implements ReactiveController {
  private listeners?: ListenerGroup;

  constructor(
    host: ReactiveControllerHost,
    private readonly app: App,
  ) {
    host.addController(this);
  }

  hostConnected(): void {
    this.listeners = new ListenerGroup();
    void this.listeners.listen([
      window.TauriBridge.event.listen("tray-request", ({ payload }) => void this.run(payload)),
    ]);
  }

  hostDisconnected(): void {
    this.listeners?.dispose();
  }

  private async run(request: unknown): Promise<void> {
    if (request === "settings") this.app.setScreen("settings");
    else if (request === "selectArea") await this.selectArea();
  }

  /** Draw an area and translate it, also in place of a session that is running. */
  private async selectArea(): Promise<void> {
    const snapshot = this.app.current();
    if (snapshot.busy === "selecting") return;
    const { action, actionDisabled } = deriveHomePresentation(snapshot);
    const possible =
      snapshot.settingsRead === "ready" &&
      !actionDisabled &&
      (action === "start" || action === "stop");
    // Home names what is missing, and has the button for it.
    if (!possible) return this.showHome();
    // Read the screen under the pointer before a stop gives it time to move.
    const target = await window.TauriBridge.invoke<{ monitor: ShortcutMonitor }>(
      "get_translation_shortcut_target",
    ).catch(() => null);
    if (action === "stop") await this.app.stop();
    if (this.app.current().running) return this.showHome();
    await this.app.start("drawn", target?.monitor);
  }

  private async showHome(): Promise<void> {
    this.app.setScreen("home");
    await window.TauriBridge.invoke("show_main_window");
  }
}
