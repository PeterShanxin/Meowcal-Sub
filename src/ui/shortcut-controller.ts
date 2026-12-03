import type { CaptureRegion, UiSnapshot } from "./contracts";
import { errorMessage } from "./error-copy";
import { deriveHomePresentation } from "./home-state";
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
  start(useSavedArea: boolean, shortcutMonitor: ShortcutMonitor): Promise<void>;
}

export class ShortcutController {
  constructor(private readonly session: Session) {}

  async listen(): Promise<() => void> {
    if (window.TauriBridge.isBrowserMode()) return () => {};
    const stop = await window.TauriBridge.event.listen(
      "translation-shortcut-invoked",
      (event) => void this.run(event.payload),
    );
    const shortcuts = await this.read();
    if (shortcuts) this.session.publish({ shortcuts });
    return stop;
  }

  private read(): Promise<ShortcutStatus | null> {
    return window.TauriBridge.invoke<ShortcutStatus>("get_translation_shortcuts").catch(() => null);
  }

  private canStart(): boolean {
    const snapshot = this.session.current();
    const presentation = deriveHomePresentation(snapshot);
    return (
      Boolean(snapshot.shortcuts?.active) &&
      !snapshot.shortcutSaving &&
      snapshot.settingsRead === "ready" &&
      !(snapshot.screen === "settings" && document.hasFocus()) &&
      presentation.action === "start" &&
      !presentation.actionDisabled
    );
  }

  private async run(action: unknown): Promise<void> {
    if (action !== "select" && action !== "continue") return;
    if (!this.canStart()) return;
    const target = await window.TauriBridge.invoke<ShortcutTarget>(
      "get_translation_shortcut_target",
    ).catch((error: unknown) => {
      this.session.publish({ error: errorMessage(error) });
      return null;
    });
    if (target && this.canStart())
      await this.session.start(action === "continue" && target.hasSavedArea, target.monitor);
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
        shortcutError: errorMessage(error),
      });
    } finally {
      this.session.publish({ shortcutSaving: false });
    }
  }
}
