import type { AppController } from "./app-controller";
import { errorMessage } from "./error-copy";
import type { ShortcutMonitor } from "./shortcut-controller";

async function startPreparedTranslation(
  signal: AbortSignal,
  shortcutMonitor: ShortcutMonitor | undefined,
  warm: () => Promise<void>,
  starting: () => void,
): Promise<boolean> {
  const { invoke, event, isBrowserMode } = window.TauriBridge;
  if (isBrowserMode()) {
    await warm();
    if (signal.aborted) return false;
    starting();
    await invoke("start_translation");
    return true;
  }

  const requestId = crypto.randomUUID();
  type Decision = "start" | "cancel" | "failed";
  let decide!: (value: Decision) => void;
  let rejectDecision!: (reason: Error) => void;
  const decision = new Promise<Decision>((resolve, reject) => {
    decide = resolve;
    rejectDecision = reject;
  });
  let cancelled = false;
  let timeout: number | undefined;
  const cancel = () => {
    cancelled = true;
    decide("cancel");
  };
  const unlisten = await event.listen("overlay-start-decision", ({ payload }) => {
    const reply = payload as { requestId: string; decision: Decision };
    if (reply.requestId !== requestId) return;
    if (reply.decision === "cancel") cancel();
    else if (timeout !== undefined) decide(reply.decision);
  });
  signal.addEventListener("abort", cancel);
  let failure: string | undefined;

  async function reportModelResult(): Promise<Decision> {
    try {
      await warm();
    } catch (error) {
      failure = errorMessage(error);
    }
    if (cancelled) return "cancel";
    // The island arbitrates a click racing either model outcome on its event loop.
    timeout = window.setTimeout(() => {
      const message =
        failure ?? "Translation stopped unexpectedly. Select the subtitle area to start again.";
      if (failure === undefined)
        void event.emit("overlay-preparation-failed", { requestId, message }).catch(console.warn);
      rejectDecision(new Error(message));
    }, 5000);
    if (failure === undefined) await event.emit("overlay-model-ready", { requestId });
    else await event.emit("overlay-preparation-failed", { requestId, message: failure });
    return decision;
  }
  try {
    if (signal.aborted) return false;
    await invoke("prepare_translation", { requestId, shortcutMonitor });
    const result = cancelled ? "cancel" : await Promise.race([decision, reportModelResult()]);
    window.clearTimeout(timeout);
    if (result === "cancel" || cancelled) {
      await invoke("cancel_translation_preparation", { requestId });
      return false;
    }
    if (failure !== undefined) throw new Error(failure);
    if (result !== "start") return false;
    starting();
    try {
      await invoke("start_translation", { requestId });
    } catch (error) {
      await event.emit("overlay-preparation-failed", { requestId, message: errorMessage(error) });
      throw error;
    }
    return true;
  } finally {
    window.clearTimeout(timeout);
    signal.removeEventListener("abort", cancel);
    unlisten();
  }
}

export class TranslationPreparation {
  private attempt?: AbortController;
  constructor(
    private home: Pick<AppController, "publish" | "current" | "saveSettings">,
    private ready: () => Promise<unknown>,
  ) {}

  cancel() {
    this.attempt?.abort();
  }

  async start(monitor?: ShortcutMonitor) {
    const attempt = new AbortController();
    this.attempt = attempt;
    this.home.publish({ busy: "warming", error: null, notice: null, captureWarning: null });
    try {
      const started = await startPreparedTranslation(
        attempt.signal,
        monitor,
        async () => {
          await this.home.saveSettings(true);
          if (!attempt.signal.aborted) await this.ready();
        },
        () => this.home.publish({ busy: "starting" }),
      );
      if (attempt.signal.aborted) return;
      if (!started) this.home.publish({ running: false, busy: "idle" });
      else if (this.home.current().busy === "starting")
        this.home.publish({ running: true, busy: "idle", notice: "Translation started" });
    } catch (error) {
      if (!attempt.signal.aborted)
        this.home.publish({ running: false, busy: "idle", error: errorMessage(error) });
    } finally {
      if (this.attempt === attempt) this.attempt = undefined;
    }
  }
}
