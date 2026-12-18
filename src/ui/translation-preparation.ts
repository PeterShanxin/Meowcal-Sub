import type { AppController } from "./app-controller";
import { errorMessage } from "./error-copy";
import { automaticStep } from "./setup-progress";
import type { ShortcutMonitor } from "./shortcut-controller";
import type { StartAreas } from "./contracts";
import { acknowledgeFindHint } from "./find-subtitles-hint";

function wasCancelled(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "PREPARATION_CANCELLED"
  );
}

export class TranslationPreparation {
  // Correlates Home updates only. Rust owns the reservation even if Home reloads.
  private request?: string;
  constructor(
    private home: Pick<AppController, "publish" | "current" | "saveSettings">,
    private ready: () => Promise<unknown>,
  ) {}

  detach() {
    this.request = undefined;
  }

  listen() {
    return window.TauriBridge.event.listen("translation-preparation-cancelled", ({ payload }) => {
      if (!this.request || (payload as { requestId?: string } | null)?.requestId !== this.request)
        return;
      this.detach();
      this.home.publish({ running: false, busy: "idle", error: null });
    });
  }

  async start(shortcutMonitor?: ShortcutMonitor, areas?: StartAreas) {
    const { invoke, isBrowserMode } = window.TauriBridge;
    const native = !isBrowserMode();
    const requestId = crypto.randomUUID();
    this.request = requestId;
    // Starting this way once is as good as reading what it does.
    if (areas === "find") acknowledgeFindHint();
    this.home.publish({
      busy: "warming",
      startStep: undefined,
      error: null,
      notice: null,
      captureWarning: null,
      readerSession: undefined,
    });
    try {
      if (native) await invoke("prepare_translation", { requestId, shortcutMonitor, areas });
      if (this.request !== requestId) return;
      try {
        await this.home.saveSettings(true);
        if (this.request !== requestId) return;
        // The first start after a Core install or update measures each translation
        // option; name the one being measured instead of a bare spinner.
        const unlisten = await window.TauriBridge.event.listen(
          "engine-ready-progress",
          ({ payload }) => {
            const step = typeof payload === "string" ? automaticStep(payload) : undefined;
            if (step && this.request === requestId) this.home.publish({ startStep: step });
          },
        );
        try {
          if (this.request !== requestId) return;
          await this.ready();
        } finally {
          unlisten();
          if (this.request === requestId) this.home.publish({ startStep: undefined });
        }
      } catch (error) {
        if (this.request !== requestId) return;
        if (native) {
          const matched = await invoke<boolean>("fail_translation_preparation", {
            requestId,
            message: errorMessage(error),
          }).catch((reportError) => {
            console.warn("Could not report preparation failure", reportError);
            return true; // Home still reports the original model error.
          });
          if (!matched) {
            if (this.request === requestId) this.home.publish({ running: false, busy: "idle" });
            return;
          }
        }
        throw error;
      }
      if (this.request !== requestId) return;
      this.home.publish({ busy: "starting" });
      if (native) await invoke("start_translation", { requestId, areas });
      else await invoke("start_translation");
      if (this.request === requestId && this.home.current().busy === "starting")
        this.home.publish({ running: true, busy: "idle", notice: "Translation started" });
    } catch (error) {
      if (this.request === requestId)
        this.home.publish({
          running: false,
          busy: "idle",
          error: wasCancelled(error) ? null : errorMessage(error),
        });
    } finally {
      if (this.request === requestId) this.detach();
    }
  }
}
