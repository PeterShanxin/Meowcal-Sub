import type { CaptureRegion, UiSnapshot } from "./contracts";
import type { ListenerGroup } from "./listener-group";

type DisplayContext = {
  region: CaptureRegion | null;
  lastAreas?: boolean;
  captureBorder?: boolean;
  settingsRecovery?: UiSnapshot["settingsRecovery"];
};

export class DisplayController {
  private timer: number | null = null;
  private revision = 0;

  constructor(
    private readonly listeners: ListenerGroup,
    private readonly publish: (patch: Partial<UiSnapshot>) => void,
  ) {}

  async read(): Promise<Partial<UiSnapshot>> {
    if (this.listeners.disposed || window.TauriBridge.isBrowserMode()) return {};
    try {
      const context = await window.TauriBridge.invoke<DisplayContext>("get_display_context");
      return context
        ? {
            region: context.region,
            lastAreas: context.lastAreas === true,
            captureBorder: context.captureBorder === true,
            settingsRecovery: context.settingsRecovery ?? null,
          }
        : {};
    } catch (error) {
      console.warn("[Meowcal] Display context unavailable", error);
      return {};
    }
  }

  async start(): Promise<void> {
    this.listeners.add(() => {
      if (this.timer !== null) window.clearTimeout(this.timer);
    });
    await this.listeners.listen([
      window.TauriBridge.event.listen("display-context-changed", () => {
        if (this.listeners.disposed) return;
        const revision = ++this.revision;
        if (this.timer !== null) window.clearTimeout(this.timer);
        this.timer = window.setTimeout(async () => {
          this.timer = null;
          const patch = await this.read();
          if (!this.listeners.disposed && revision === this.revision) this.publish(patch);
        }, 150);
      }),
      window.TauriBridge.event.listen("display-invalidated", (event) => {
        if (this.listeners.disposed) return;
        ++this.revision;
        if (this.timer !== null) window.clearTimeout(this.timer);
        this.timer = null;
        this.publish({
          running: false,
          busy: "idle",
          region: null,
          lastAreas: false,
          notice: null,
          captureWarning: null,
          error: String(event.payload),
        });
      }),
    ]);
  }
}
