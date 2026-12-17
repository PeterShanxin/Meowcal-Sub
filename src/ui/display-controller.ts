import type { CaptureRegion, UiSnapshot } from "./contracts";
import { ListenerGroup } from "./listener-group";

type DisplayContext = { region: CaptureRegion | null; captureBorder?: boolean };

export class DisplayController {
  private timer: number | null = null;
  private listeners = new ListenerGroup();
  private revision = 0;

  constructor(private readonly publish: (patch: Partial<UiSnapshot>) => void) {}

  async read(): Promise<Partial<UiSnapshot>> {
    if (window.TauriBridge.isBrowserMode()) return {};
    try {
      const context = await window.TauriBridge.invoke<DisplayContext>("get_display_context");
      return context
        ? { region: context.region, captureBorder: context.captureBorder === true }
        : {};
    } catch (error) {
      console.warn("[Meowcal] Display context unavailable", error);
      return {};
    }
  }

  async start(): Promise<() => void> {
    await this.listeners.listen([
      window.TauriBridge.event.listen("display-context-changed", () => {
        const revision = ++this.revision;
        if (this.timer !== null) window.clearTimeout(this.timer);
        this.timer = window.setTimeout(async () => {
          this.timer = null;
          const patch = await this.read();
          if (!this.listeners.disposed && revision === this.revision) this.publish(patch);
        }, 150);
      }),
      window.TauriBridge.event.listen("display-invalidated", (event) => {
        ++this.revision;
        if (this.timer !== null) window.clearTimeout(this.timer);
        this.timer = null;
        this.publish({
          running: false,
          busy: "idle",
          region: null,
          notice: null,
          captureWarning: null,
          error: String(event.payload),
        });
      }),
    ]);
    return () => this.dispose();
  }

  dispose(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.listeners.dispose();
  }
}
