import { failedStart } from "./translation-preparation";
import type { CaptureRegion, PrimaryAction, StartAreas, UiSnapshot } from "./contracts";
import { errorMessage } from "./error-copy";
import { deriveHomePresentation } from "./home-state";
import type { ListenerGroup } from "./listener-group";
import type { ShortcutConfig, ShortcutStatus } from "./shortcut-settings";

export interface ShortcutMonitor {
  deviceId: string;
  bounds: CaptureRegion;
  scaleFactor: number;
}

interface ShortcutTarget {
  monitor: ShortcutMonitor;
  hasSavedArea: boolean;
}

interface Session {
  current(): UiSnapshot;
  publish(patch: Partial<UiSnapshot>): void;
  start(areas: StartAreas, shortcutMonitor: ShortcutMonitor): Promise<void>;
  stop(): Promise<void>;
}

export class ShortcutController {
  constructor(private readonly session: Session) {}

  async listen(listeners: ListenerGroup): Promise<boolean> {
    if (window.TauriBridge.isBrowserMode()) return !listeners.disposed;
    const ready = await listeners.listen([
      window.TauriBridge.event.listen("translation-shortcut-invoked", (event) => {
        if (!listeners.disposed) void this.run(event.payload);
      }),
      window.TauriBridge.event.listen("display-reselect", ({ payload }) => {
        if (!listeners.disposed) void this.session.start("drawn", payload as ShortcutMonitor);
      }),
    ]);
    if (!ready) return false;
    const shortcuts = await this.read();
    if (shortcuts && !listeners.disposed) this.session.publish({ shortcuts });
    return !listeners.disposed;
  }

  private read(): Promise<ShortcutStatus | null> {
    return window.TauriBridge.invoke<ShortcutStatus>("get_translation_shortcuts").catch(() => null);
  }

  private availableAction(action: "select" | "continue"): PrimaryAction | null {
    const snapshot = this.session.current();
    const presentation = deriveHomePresentation(snapshot);
    const ready =
      (action === "select" ? snapshot.shortcuts?.selectActive : snapshot.shortcuts?.savedActive) &&
      !snapshot.shortcutSaving &&
      snapshot.settingsRead === "ready" &&
      !(snapshot.screen === "settings" && document.hasFocus()) &&
      !presentation.actionDisabled;
    return ready ? presentation.action : null;
  }

  private async run(action: unknown): Promise<void> {
    if (action !== "select" && action !== "continue") return;
    const available = this.availableAction(action);
    if (action === "continue" && available === "stop") return this.session.stop();
    if (available !== "start") return;
    const target = await window.TauriBridge.invoke<ShortcutTarget>(
      "get_translation_shortcut_target",
    ).catch((error: unknown) => {
      this.session.publish(failedStart(this.session.current(), error, { areas: "drawn" }));
      return null;
    });
    if (!target || this.availableAction(action) !== "start") return;
    // Each shortcut does what its Home button does: one starts afresh, by
    // finding the subtitles or drawing an area, and the other reuses the last areas.
    const fresh: StartAreas = this.session.current().settings.findSubtitles ? "find" : "drawn";
    const areas: StartAreas = action === "continue" && target.hasSavedArea ? "last" : fresh;
    await this.session.start(areas, target.monitor);
  }

  async save(config: ShortcutConfig): Promise<void> {
    if (this.session.current().shortcutSaving) return;
    this.session.publish({ shortcutSaving: true, shortcutError: null });
    try {
      const shortcuts = await window.TauriBridge.invoke<ShortcutStatus>(
        "set_translation_shortcuts",
        { config },
      );
      this.session.publish({ shortcuts });
    } catch (error) {
      const shortcuts = await this.read();
      this.session.publish({
        ...(shortcuts ? { shortcuts } : {}),
        shortcutError: { code: errorMessage(error), config },
      });
    } finally {
      this.session.publish({ shortcutSaving: false });
    }
  }
}
