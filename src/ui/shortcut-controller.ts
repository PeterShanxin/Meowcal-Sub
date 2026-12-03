import type { CaptureRegion, UiSnapshot } from "./contracts";
import { errorMessage } from "./error-copy";
import { deriveHomePresentation } from "./home-state";
import type { ShortcutConfig, ShortcutStatus } from "./shortcut-settings";

interface Session {
  current(): UiSnapshot;
  publish(patch: Partial<UiSnapshot>): void;
  start(useSavedArea: boolean, useCursor: boolean): Promise<void>;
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

  private async run(action: unknown): Promise<void> {
    if (action !== "select" && action !== "continue") return;
    const snapshot = this.session.current();
    if (
      !snapshot.shortcuts?.active ||
      snapshot.shortcutSaving ||
      (snapshot.screen === "settings" && document.hasFocus()) ||
      deriveHomePresentation(snapshot).action !== "start"
    )
      return;
    const region =
      action === "continue"
        ? await window.TauriBridge.invoke<CaptureRegion | null>("get_capture_region", {
            useCursor: true,
          }).catch(() => null)
        : null;
    await this.session.start(region !== null, true);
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
