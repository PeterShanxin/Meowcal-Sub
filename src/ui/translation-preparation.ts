import type { AppController } from "./app-controller";
import type { EngineStatusController } from "./engine-status-controller";
import { errorMessage } from "./error-copy";
import { ListenerGroup } from "./listener-group";
import { automaticStep } from "./setup-progress";
import type { ShortcutMonitor } from "./shortcut-controller";
import type { StartAreas, UiSnapshot } from "./contracts";

// A new operation can temporarily own the toast. Restore the failed start when it finishes.
export function visibleSnapshot(snapshot: UiSnapshot): UiSnapshot {
  if (snapshot.error || snapshot.busy !== "idle" || !snapshot.startFailure) return snapshot;
  return { ...snapshot, error: snapshot.startFailure.message };
}

export function failedStart(
  snapshot: UiSnapshot,
  error: unknown,
  intent: Pick<NonNullable<UiSnapshot["startFailure"]>, "areas" | "monitor" | "requestId">,
) {
  return {
    error: null,
    startFailure: {
      ...intent,
      message: errorMessage(error) || "Unknown error",
      source: snapshot.settings.sourceLanguage,
    },
  };
}

export async function foldFailedStart(requestId?: string) {
  if (!requestId) return;
  await window.TauriBridge.invoke("dismiss_preparation_failure", { requestId }).catch(console.warn);
}

/** Clears the message on screen. A failed start covers an acceleration failure, which shows next. */
export function clearedMessage(snapshot: UiSnapshot): Partial<UiSnapshot> {
  const failure = snapshot.error ? undefined : snapshot.startFailure;
  void foldFailedStart(failure?.requestId);
  return {
    error: null,
    notice: null,
    ...(failure ? { startFailure: undefined } : { automaticFailure: undefined }),
  };
}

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
  private progress?: ListenerGroup;
  constructor(
    private home: Pick<AppController, "publish" | "current" | "saveSettings">,
    private engine: Pick<EngineStatusController, "ready">,
  ) {}

  detach() {
    this.request = undefined;
    this.progress?.dispose();
    this.progress = undefined;
  }

  listen() {
    return window.TauriBridge.event.listen("translation-preparation-cancelled", ({ payload }) => {
      if (!this.request || (payload as { requestId?: string } | null)?.requestId !== this.request)
        return;
      this.detach();
      this.home.publish({ running: false, busy: "idle", error: null });
    });
  }

  private async warmup(requestId: string) {
    const active = () => this.request === requestId;
    const progress = new ListenerGroup();
    this.progress = progress;
    try {
      // The first start after a Core change can measure several translation options.
      const subscribed = await progress.listen([
        window.TauriBridge.event.listen("engine-ready-progress", ({ payload }) => {
          const step = typeof payload === "string" ? automaticStep(payload) : undefined;
          if (step && active()) this.home.publish({ startStep: step });
        }),
      ]);
      if (subscribed && active()) await this.engine.ready(active);
    } catch (error) {
      if (errorMessage(error) !== "The local translation engine is not ready yet.") throw error;
      const engine = this.home.current().engine;
      if (engine?.supportCode) throw new Error(engine.supportCode);
      if (engine?.phase === "busy") throw new Error("ENGINE_RUNTIME_BUSY");
      throw error;
    } finally {
      progress.dispose();
      if (active()) {
        this.progress = undefined;
        this.home.publish({ startStep: undefined });
      }
    }
  }

  async start(shortcutMonitor?: ShortcutMonitor, areas?: StartAreas) {
    const { invoke, isBrowserMode } = window.TauriBridge;
    const native = !isBrowserMode();
    const requestId = crypto.randomUUID();
    this.detach();
    this.request = requestId;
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
        await this.warmup(requestId);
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
      if (this.request !== requestId) return;
      if (this.home.current().busy !== "starting") this.home.publish({ startFailure: undefined });
      else
        this.home.publish({
          running: true,
          busy: "idle",
          startFailure: undefined,
          notice: "Translation started",
        });
    } catch (error) {
      if (this.request === requestId)
        this.home.publish({
          running: false,
          busy: "idle",
          error: null,
          ...(!wasCancelled(error) &&
            failedStart(this.home.current(), error, {
              requestId,
              areas: areas ?? "drawn",
              monitor: shortcutMonitor,
            })),
        });
    } finally {
      if (this.request === requestId) this.detach();
    }
  }
}
