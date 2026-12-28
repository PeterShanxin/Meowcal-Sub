import type { EngineStatus, UiSnapshot } from "./contracts";
import type { AppController } from "./app-controller";
import { t } from "../i18n";
import { errorMessage } from "./error-copy";
import { failureCause, setupFailureCode } from "./setup-failure";
import { coreStep, repairStep } from "./setup-lines";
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

const folderErrors: Record<string, string> = {
  ENGINE_FOLDER_ACCESS: "Choose a folder you can read and write to.",
  ENGINE_FOLDER_UNKNOWN: "This folder has no engine for this PC.",
  ENGINE_FOLDER_MODEL: "The model is missing or damaged. Choose another folder.",
  ENGINE_FOLDER_RUNTIME: "The engine is incomplete or damaged. Repair can reuse the model.",
  ENGINE_FOLDER_SAVE: "Couldn’t save the new folder. Try again.",
};

export function locateEngineFolder(controller: AppController): Promise<void> {
  return folderAction(controller, "choose");
}

export async function repairEngineFolder(controller: AppController): Promise<void> {
  if (controller.current().engine?.repairPercent != null) {
    controller.engines.repairCancelled = true;
    await window.TauriBridge.invoke("cancel_engine_repair");
    return;
  }
  await folderAction(controller, "repair");
}

async function folderAction(controller: AppController, action: "choose" | "repair") {
  const { engine, busy } = controller.current();
  if (
    action === "repair" &&
    (busy !== "idle" || (engine?.repairBytes == null && !engine?.recoveryError))
  )
    return;
  controller.engines.setLocating(true);
  controller.publish({ busy: "saving", error: null, notice: null });
  let stop: (() => void) | undefined;
  let failure: string | null = null;
  try {
    if (action === "choose") {
      const folder = await window.TauriBridge.invoke<string | null>("plugin:dialog|open", {
        options: { directory: true, multiple: false, title: t("Choose folder") },
      });
      if (folder) await window.TauriBridge.invoke("locate_engine_folder", { folder });
      return;
    }
    if (!engine) return;
    if (engine.recoveryError) {
      await window.TauriBridge.invoke("repair_engine_folder", { expectedBytes: null });
      return;
    }
    controller.engines.repairCancelled = false;
    const progress = (repairPercent: number | "checking") =>
      controller.publish({ engine: { ...engine, repairPercent } });
    progress(0);
    const items = engineItems(engine.repairDownloads ?? null);
    let overall = notStarted;
    stop = await window.TauriBridge.event.listen("engine-repair-progress", ({ payload }) => {
      const line = String(payload);
      if (line === "registered" && controller.engines.repairCancelled) {
        void window.TauriBridge.invoke("cancel_engine_repair");
      } else if (line.startsWith("Repair:")) {
        progress(repairStep(line)?.percent ?? "checking");
      } else {
        const step = coreStep(line);
        if (!step) return;
        overall = advance(overall, items, step);
        progress(overall.percent);
      }
    });
    if (!controller.engines.repairCancelled)
      await window.TauriBridge.invoke("repair_engine_folder", {
        expectedBytes: engine.repairBytes,
      });
  } catch (error) {
    const reason = errorMessage(error);
    if (reason !== "ENGINE_FOLDER_CHANGED" && reason !== "ENGINE_REPAIR_CANCELLED")
      failure =
        action === "choose"
          ? (folderErrors[reason] ?? "Couldn’t open the engine. Try again.")
          : (failureCause(setupFailureCode(reason), reason) ??
            "Couldn’t finish this action. Try again.");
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
  private readonly readers = new Set<Promise<EngineStatus>>();
  private overlap?: { revision: number; busy: boolean; cleared: boolean };
  private preparation: Promise<EngineStatus> | null = null;
  private startActive?: () => boolean;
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
    // A focus poll must not invalidate Start's status read or compete with selector prewarm.
    const prewarming =
      this.preparation && ["notRunning", "notrunning"].includes(this.current?.phase ?? "");
    if (command === "refresh_engine_status" && (this.startActive?.() || prewarming))
      return this.current ?? fallback;
    const revision = ++this.revision;
    if ((this.readers.size || this.checking) && !window.TauriBridge.isBrowserMode()) {
      this.overlap = { revision, busy: false, cleared: false };
    }
    let result: EngineStatus | undefined;
    try {
      result = await this.poll(command);
    } catch (error) {
      console.warn(`[Meowcal] ${command} unavailable`, error);
      result = programStatus(error);
    }
    const engine = result ?? fallback;
    if (!this.disposed && revision === this.revision) this.accept(engine);
    this.finishPoll(revision, result);
    return engine;
  }

  private async poll(command: string): Promise<EngineStatus> {
    const read = window.TauriBridge.invoke<EngineStatus>(command);
    this.readers.add(read);
    try {
      return await read;
    } finally {
      this.readers.delete(read);
    }
  }

  // A native poll can report busy while another poll owns the transport.
  // Once all of them finish, advance the first scheduled retry only if an
  // older poll got through. Never publish that older reply.
  private finishPoll(revision: number, result: EngineStatus | undefined): void {
    const overlap = this.overlap;
    if (!overlap || overlap.revision !== this.revision || this.disposed) return;
    if (revision === overlap.revision) overlap.busy = result?.phase === "busy";
    else if (result?.phase && result.phase !== "busy") overlap.cleared = true;
    if (this.readers.size || this.checking || this.startActive?.()) return;
    this.overlap = undefined;
    if (overlap.busy && overlap.cleared && this.timer !== null) {
      this.cancelTimer();
      void this.recheck();
    }
  }

  private accept(engine: EngineStatus): void {
    if (
      this.owner &&
      this.missing &&
      ["ready", "notRunning", "notrunning"].includes(engine.phase ?? "")
    ) {
      void refreshLanguageCatalog(this.owner, true);
      void window.TauriBridge.invoke<string[]>("get_ocr_languages")
        .then((tags) => {
          if (!this.disposed && tags) this.publish({ ocrLanguages: new Set(tags) });
        })
        .catch((error) => console.warn("Could not refresh OCR languages", error));
    }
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
      this.current?.recoveryError ||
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
    if (this.startActive?.()) return;
    const revision = this.revision;
    this.checking = true;
    this.overlap = undefined;
    this.attempts++;
    let engine: EngineStatus | undefined;
    try {
      engine = await this.poll("refresh_engine_status");
      if (!this.disposed && revision === this.revision) this.accept(engine);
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
    const ownsStart = () =>
      !this.disposed && !this.locating && revision === this.revision && active();
    const check = () => {
      if (!ownsStart()) throw new Error("Engine status changed. Try again.");
    };
    this.startActive = ownsStart;
    try {
      if (this.readers.size && !window.TauriBridge.isBrowserMode())
        await Promise.allSettled(this.readers);
      // Home still owns the result of a shared warmup if this Start is cancelled.
      if (this.preparation) await this.preparation;
      check();
      revision = ++this.revision;
      let engine = await window.TauriBridge.invoke<EngineStatus>("refresh_engine_status");
      check();
      if (["notRunning", "notrunning", "preparing"].includes(engine.phase ?? "")) {
        engine = await this.prepare();
        check();
      }
      this.accept(engine);
      if (engine.phase !== "ready")
        throw new Error("The local translation engine is not ready yet.");
      return engine;
    } finally {
      if (this.startActive === ownsStart) {
        this.startActive = undefined;
        if (["busy", "folderMissing"].includes(this.current?.phase ?? "")) this.scheduleRecheck();
      }
    }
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
