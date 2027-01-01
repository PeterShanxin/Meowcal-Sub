import type { EngineStatus } from "./contracts";
import type { ListenerGroup } from "./listener-group";

import { SETUP_DONE_KEY as COMPLETED_KEY } from "./setup-plan";

export class InitialSetup {
  private pending = false;

  constructor(private readonly listeners: ListenerGroup) {}

  async start(
    engine: EngineStatus | undefined,
    configuredModel: string | null,
  ): Promise<string | null> {
    const installed =
      Boolean(configuredModel) &&
      ["ready", "notRunning", "notrunning"].includes(engine?.phase ?? "");
    if (
      engine?.searching ||
      engine?.phase === "folderMissing" ||
      localStorage.getItem(COMPLETED_KEY) === "true"
    ) {
      await window.TauriBridge.invoke("show_main_after_setup");
      return null;
    }
    this.pending = true;
    try {
      if (installed) await window.TauriBridge.invoke("open_engine_wizard", { existing: true });
      else await window.TauriBridge.invoke("open_engine_wizard");
      return null;
    } catch (error) {
      this.pending = false;
      if (this.listeners.disposed) return null;
      await window.TauriBridge.invoke("show_main_after_setup").catch(() => {});
      return error instanceof Error ? error.message : String(error);
    }
  }

  listen(onPrivacy: () => void) {
    return window.TauriBridge.event.listen("engine-wizard-closed", ({ payload }) => {
      if (this.listeners.disposed) return;
      this.closed(payload);
      const result = payload as { modelDownloaded?: boolean; openPrivacy?: boolean } | null;
      if (result?.modelDownloaded === true && result.openPrivacy === true) onPrivacy();
    });
  }

  closed(payload: unknown): void {
    if (this.listeners.disposed) return;
    const completed = Boolean((payload as { modelDownloaded?: boolean } | null)?.modelDownloaded);
    if (completed) localStorage.setItem(COMPLETED_KEY, "true");
    if (this.pending) {
      this.pending = false;
      void window.TauriBridge.invoke(
        completed ? "show_main_after_setup" : "quit_initial_setup",
      ).catch(() => {});
    }
  }
}
