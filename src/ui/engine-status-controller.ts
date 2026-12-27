import type { EngineStatus, UiSnapshot } from "./contracts";
import type { AppController } from "./app-controller";
import { t } from "../i18n";
import { errorMessage } from "./error-copy";
import { failureCause, setupFailureCode } from "./setup-failure";
import { coreStep } from "./setup-lines";
import { advance, notStarted } from "./setup-overall";
import { engineItems } from "./setup-plan";
import { appProgramFailure } from "./store-repair";
import { refreshLanguageCatalog } from "./settings-feedback";

function programStatus(error: unknown): EngineStatus | undefined {
  const message = errorMessage(error);
  if (appProgramFailure(message))
    return { phase: "error", supportCode: setupFailureCode(message), message };
}

const RECHECK_INTERVAL_MS = 1000;
const MAX_RECHECKS = 120;

export async function locateEngineFolder(controller: AppController): Promise<void> {
  controller.engines.setLocating(true);
  controller.publish({ busy: "saving", error: null, notice: null });
  let failure: string | null = null;
  try {
    const folder = await window.TauriBridge.invoke<string | null>("plugin:dialog|open", {
      options: { directory: true, multiple: false, title: t("Choose folder") },
    });
    if (!folder) return;
    await window.TauriBridge.invoke("locate_engine_folder", { folder });
  } catch (error) {
    const reason = errorMessage(error);
    const failures: Record<string, string> = {
      ENGINE_FOLDER_ACCESS: "Choose a folder you can read and write to.",
      ENGINE_FOLDER_UNKNOWN: "This folder has no engine for this PC.",
      ENGINE_FOLDER_MODEL: "The model is missing or damaged. Choose another folder.",
      ENGINE_FOLDER_RUNTIME: "The engine is incomplete or damaged. Repair can reuse the model.",
      ENGINE_FOLDER_SAVE: "Couldn’t save the new folder. Try again.",
    };
    if (reason !== "ENGINE_FOLDER_CHANGED")
      failure = failures[reason] ?? "Couldn’t open the engine. Try again.";
  } finally {
    controller.engines.setLocating(false);
    await controller.refresh();
    controller.publish({ busy: "idle", error: failure });
  }
}

export async function repairEngineFolder(controller: AppController): Promise<void> {
  const { engine, busy } = controller.current();
  if (engine?.repairPercent != null) {
    controller.engines.repairCancelled = true;
    await window.TauriBridge.invoke("cancel_engine_repair");
    return;
  }
  if (busy !== "idle" || engine?.repairBytes == null) return;
  controller.engines.repairCancelled = false;
  controller.engines.setLocating(true);
  const progress = (repairPercent: number) =>
    controller.publish({ engine: { ...engine, repairPercent } });
  controller.publish({ busy: "saving", error: null, notice: null });
  progress(0);
  let stop: (() => void) | undefined;
  let failure: string | null = null;
  try {
    const items = engineItems(engine.repairDownloads ?? null);
    let overall = notStarted;
    stop = await window.TauriBridge.event.listen("engine-repair-progress", ({ payload }) => {
      if (payload === "registered" && controller.engines.repairCancelled) {
        void window.TauriBridge.invoke("cancel_engine_repair");
        return;
      }
      const step = coreStep(String(payload));
      if (step) {
        overall = advance(overall, items, step);
        progress(overall.percent);
      }
    });
    if (controller.engines.repairCancelled) return;
    await window.TauriBridge.invoke("repair_engine_folder", { expectedBytes: engine.repairBytes });
  } catch (error) {
    const reason = errorMessage(error);
    if (reason !== "ENGINE_FOLDER_CHANGED" && reason !== "ENGINE_REPAIR_CANCELLED")
      failure =
        failureCause(setupFailureCode(reason), reason) ?? "Couldn’t finish this action. Try again.";
  } finally {
    stop?.();
    controller.publish({ engine });
    controller.engines.setLocating(false);
    await controller.refresh();
    controller.publish({ busy: "idle", error: failure });
  }
}

export class EngineStatusController {
  private revision = 0;
  private disposed = false;
  private current: EngineStatus | undefined;
  private readers = 0;
  private overlap?: { revision: number; busy: boolean; cleared: boolean };
  private preparation: Promise<EngineStatus> | null = null;
  private timer: number | null = null;
  private checking = false;
  private attempts = 0;
  repairCancelled = false;
  private locating = false;
  private missing = false;

  constructor(
    private readonly publish: (patch: Partial<UiSnapshot>) => void,
    private readonly owner?: AppController,
  ) {}

  setLocating(active: boolean): void {
    this.locating = active;
    ++this.revision;
    this.cancelTimer();
  }

  async read(command: string, fallback: EngineStatus): Promise<EngineStatus> {
    if (this.locating) return this.current ?? fallback;
    // Focus returns as the selector closes. Keep Start available while our warmup owns Core.
    if (
      this.preparation &&
      (this.current?.phase === "notRunning" || this.current?.phase === "notrunning")
    )
      return this.current;
    const revision = ++this.revision;
    if ((this.readers > 0 || this.checking) && !window.TauriBridge.isBrowserMode()) {
      this.overlap = { revision, busy: false, cleared: false };
    }
    this.readers++;
    let result: EngineStatus | undefined;
    try {
      result = await window.TauriBridge.invoke<EngineStatus>(command);
    } catch (error) {
      console.warn(`[Meowcal] ${command} unavailable`, error);
      result = programStatus(error);
    } finally {
      this.readers--;
    }
    const engine = result ?? fallback;
    if (!this.disposed && revision === this.revision) this.accept(engine);
    this.finishPoll(revision, result);
    return engine;
  }

  // A native poll can report busy while another poll owns the transport.
  // Once all of them finish, advance the first scheduled retry only if an
  // older poll got through. Never publish that older reply.
  private finishPoll(revision: number, result: EngineStatus | undefined): void {
    const overlap = this.overlap;
    if (!overlap || overlap.revision !== this.revision || this.disposed) return;
    if (revision === overlap.revision) overlap.busy = result?.phase === "busy";
    else if (result?.phase && result.phase !== "busy") overlap.cleared = true;
    if (this.readers || this.checking) return;
    this.overlap = undefined;
    if (overlap.busy && overlap.cleared && this.timer !== null) {
      this.cancelTimer();
      void this.recheck();
    }
  }

  private accept(engine: EngineStatus): void {
    if (engine?.searching) this.missing = true;
    else if (engine?.phase !== "busy") this.missing = engine?.phase === "folderMissing";
    if (this.current?.phase !== "busy") this.attempts = 0;
    this.current = engine;
    this.publish({ engine });
    if (engine?.phase === "busy" || engine?.phase === "folderMissing") this.scheduleRecheck();
    else this.cancelTimer();
  }

  private scheduleRecheck(): void {
    if (
      this.disposed ||
      this.locating ||
      this.timer !== null ||
      this.checking ||
      (this.attempts >= MAX_RECHECKS && !this.missing)
    )
      return;
    this.timer = window.setTimeout(
      () => {
        this.timer = null;
        void this.recheck();
      },
      this.current?.phase === "folderMissing" ? 5000 : RECHECK_INTERVAL_MS,
    );
  }

  private async recheck(): Promise<void> {
    const revision = this.revision;
    this.checking = true;
    this.overlap = undefined;
    this.attempts++;
    let engine: EngineStatus | undefined;
    try {
      engine = await window.TauriBridge.invoke<EngineStatus>("refresh_engine_status");
      if (!this.disposed && revision === this.revision) {
        if (
          this.owner &&
          this.missing &&
          ["ready", "notRunning", "notrunning"].includes(engine.phase ?? "")
        )
          void refreshLanguageCatalog(this.owner, true);
        this.accept(engine);
      }
    } catch (error) {
      if (!this.disposed && revision === this.revision) {
        const failure = programStatus(error);
        if (!failure && this.current?.searching) return;
        if (!failure && this.missing) {
          this.accept({ ...this.current, phase: "folderMissing" });
          return;
        }
        this.accept(failure ?? { ...this.current, phase: "error" });
        if (!failure) this.publish({ error: errorMessage(error) });
      }
    } finally {
      this.checking = false;
      if (this.current?.phase === "busy" || this.current?.phase === "folderMissing")
        this.scheduleRecheck();
      this.finishPoll(revision, engine);
    }
  }

  async finishPreparation(engine: EngineStatus | undefined): Promise<void> {
    if (this.disposed || engine !== this.current || engine?.phase !== "preparing") return;
    await this.completePreparation(engine);
  }

  async prewarm(): Promise<void> {
    const engine = this.current;
    if (this.disposed || !engine || !["notRunning", "notrunning"].includes(engine.phase ?? ""))
      return;
    await this.completePreparation(engine);
  }

  private async completePreparation(engine: EngineStatus): Promise<void> {
    const revision = this.revision;
    try {
      const ready = await this.prepare();
      if (!this.disposed && revision === this.revision) this.accept(ready);
    } catch (error) {
      if (!this.disposed && revision === this.revision) {
        if (engine.phase === "preparing") this.accept({ ...engine, phase: "error" });
        this.publish({ error: error instanceof Error ? error.message : String(error) });
      }
    }
  }

  private prepare(): Promise<EngineStatus> {
    this.preparation ??= window.TauriBridge.invoke<EngineStatus>("make_engine_ready").finally(
      () => {
        this.preparation = null;
      },
    );
    return this.preparation;
  }

  async ready(active: () => boolean = () => true): Promise<EngineStatus> {
    let revision = this.revision;
    const check = () => {
      if (this.disposed || this.locating || revision !== this.revision || !active())
        throw new Error("Engine status changed. Try again.");
    };
    // Home still owns the result of a shared warmup if this Start is cancelled.
    // A status read during preparation can report busy. Wait before refreshing.
    if (this.preparation) await this.preparation;
    check();
    revision = ++this.revision;
    let engine = await window.TauriBridge.invoke<EngineStatus>("refresh_engine_status");
    // Stop can arrive while the bridge is returning a cold status.
    check();
    if (["notRunning", "notrunning", "preparing"].includes(engine.phase ?? "")) {
      engine = await this.prepare();
      check();
    }
    this.accept(engine);
    if (engine.phase !== "ready") throw new Error("The local translation engine is not ready yet.");
    return engine;
  }

  private cancelTimer(): void {
    if (this.timer !== null) window.clearTimeout(this.timer);
    this.timer = null;
  }

  dispose(): void {
    this.disposed = true;
    this.cancelTimer();
  }
}
