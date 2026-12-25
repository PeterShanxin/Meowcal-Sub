import type { UiSnapshot, UpdatesApi } from "./contracts";
import { UpdateMemory } from "./update-memory";
import { recordCheck, updateLookup } from "./update-lookup";
import {
  checkedStatus,
  checkErrorKind,
  STORE_UPDATE,
  type CheckedUpdate,
  advanceDownload,
  downloadPercent,
  interruptedUpdate,
  NO_DOWNLOAD,
  type DownloadProgress,
  shouldCheckForUpdatesAutomatically,
  updateRetryDelayMs,
  UPDATE_CHECK_TIMEOUT_MS,
  type AutoUpdateCheckSettings,
  type UpdateCheckIntent,
} from "./update-state";

export type { UpdateCheckIntent } from "./update-state";

/** The native tick comes once a minute, so a longer gap is no ordinary delay. */
const MISSED_TICKS_MS = 2 * 60_000;

class UpdateCheckTimeout extends Error {}
class UpdateCheckCancelled extends Error {}

interface ActiveCheck {
  requestId: number;
  source: UpdateCheckIntent;
  intent: UpdateCheckIntent;
  startedAtMs: number;
  startedAt: number;
  expired: boolean;
  cancelled: boolean;
  answered: boolean;
  promise: Promise<void>;
  cancel(): void;
}

export class UpdateController {
  private memory?: UpdateMemory;
  private remembered = false;
  private pending: CheckedUpdate | null = null;
  private storeManaged = false;
  private portable = false;
  private inFlightCheck: ActiveCheck | null = null;
  private nextCheckId = 0;
  private disposed = false;
  private failed = false;
  private applying = false;
  private restartPending = false;
  private installAttempt = 0;
  /** Automatic checks in a row that no source answered, and when the last one ended. */
  private unanswered = { count: 0, atMs: 0 };
  /** How much of the pending update an interrupted download holds. */
  private heldPercent: number | null = null;

  constructor(
    private readonly publish: (patch: Partial<UiSnapshot>) => void,
    private readonly answered?: () => void,
  ) {}

  private static message(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  /** What the Settings screen should show before the user asks for anything. */
  async initialState(): Promise<Pick<UiSnapshot, "update" | "appVersion" | "installedFromMsi">> {
    const identifier = await window.TauriBridge.appIdentifier?.().catch(() => null);
    this.storeManaged =
      identifier === "com.meowcal.sub.store" || identifier === "com.meowcal.sub.store.dev";
    this.portable = identifier === "com.meowcal.sub.portable";
    if (this.storeManaged || this.portable) {
      const appVersion = (await window.TauriBridge.appVersion?.().catch(() => null)) ?? null;
      return { update: this.restore(appVersion), appVersion };
    }
    const updates = window.TauriBridge.updates;
    if (!updates) return { update: { kind: "unsupported" }, appVersion: null };
    const installedFromMsi =
      (await window.TauriBridge.invoke<boolean>("installed_from_msi").catch(() => false)) === true;
    let appVersion = null;
    try {
      appVersion = await updates.currentVersion();
    } catch (error) {
      console.warn("[Meowcal] app version unavailable", error);
    }
    return { update: this.restore(appVersion), appVersion, installedFromMsi };
  }

  private restore(version: string | null): UiSnapshot["update"] {
    const channel = this.storeManaged ? "store" : this.portable ? "portable" : "installer";
    this.memory = new UpdateMemory(version, channel);
    const offer = this.memory.read();
    this.remembered = offer !== null;
    return offer ?? { kind: this.storeManaged ? "store" : "idle" };
  }

  async check(intent: UpdateCheckIntent = "manual"): Promise<void> {
    if (intent === "automatic" && (this.pending || this.failed)) return;
    const lookup = updateLookup(this.storeManaged, this.portable);
    if (this.disposed || this.applying || !lookup || this.restartPending) return;

    if (this.inFlightCheck) {
      if (intent === "manual" && this.inFlightCheck.intent === "automatic") {
        this.inFlightCheck.intent = "manual";
        this.replacePending(null);
        this.publish({ update: { kind: "checking" }, error: null, notice: null });
        recordCheck(this.inFlightCheck, "manualTakeover");
      }
      return this.inFlightCheck.promise;
    }

    const attempt: ActiveCheck = {
      requestId: ++this.nextCheckId,
      source: intent,
      intent,
      startedAtMs: Date.now(),
      startedAt: performance.now(),
      expired: false,
      cancelled: false,
      answered: false,
      promise: Promise.resolve(),
      cancel: () => {},
    };
    if (intent === "manual") {
      this.replacePending(null);
      this.publish({ update: { kind: "checking" }, error: null, notice: null });
    }
    let timer!: ReturnType<typeof setTimeout>;
    const deadline = new Promise<CheckedUpdate | null>((_, reject) => {
      attempt.cancel = () => {
        attempt.cancelled = true;
        reject(new UpdateCheckCancelled());
      };
      timer = setTimeout(() => {
        attempt.expired = true;
        reject(new UpdateCheckTimeout());
      }, UPDATE_CHECK_TIMEOUT_MS);
    });
    this.inFlightCheck = attempt;
    recordCheck(attempt, "started");
    attempt.promise = this.runCheck(attempt, lookup, deadline, timer);
    return attempt.promise;
  }

  private async runCheck(
    attempt: ActiveCheck,
    lookup: () => Promise<CheckedUpdate | null>,
    deadline: Promise<CheckedUpdate | null>,
    timer: ReturnType<typeof setTimeout>,
  ): Promise<void> {
    const request = Promise.resolve()
      .then(lookup)
      .then((update) => {
        // The native IPC can finish after our deadline or after the page closes.
        if (attempt.expired || attempt.cancelled) {
          this.close(update);
          return null;
        }
        return update;
      });
    try {
      const update = await Promise.race([request, deadline]);
      if (attempt.cancelled) {
        this.close(update);
        throw new UpdateCheckCancelled();
      }
      attempt.answered = true;
      this.unanswered.count = 0;
      this.failed = false;
      this.replacePending(update);
      this.remembered = false;
      const status = checkedStatus(update);
      this.memory?.save(status);
      this.publish({ update: status });
      recordCheck(attempt, "finished", { result: update ? "available" : "upToDate" });
    } catch (error) {
      if (attempt.cancelled || error instanceof UpdateCheckCancelled) {
        recordCheck(attempt, "finished", { result: "cancelled" });
        return;
      }
      const errorKind =
        error instanceof UpdateCheckTimeout
          ? "timeout"
          : checkErrorKind(UpdateController.message(error));
      recordCheck(attempt, "finished", {
        result: errorKind === "timeout" ? "timeout" : "failed",
        errorKind,
      });
      if (attempt.intent === "manual") {
        // Only a failed install blocks later automatic checks.
        this.failed = false;
        this.remembered = false;
        this.publish({ update: { kind: "error", step: "check", errorKind } });
      } else {
        console.warn("[Meowcal] automatic update check failed", { errorKind });
      }
    } finally {
      clearTimeout(timer);
      if (this.inFlightCheck === attempt) this.inFlightCheck = null;
      if (attempt.answered) this.answered?.();
    }
  }

  private close(update: CheckedUpdate | null): void {
    if (update && update !== STORE_UPDATE && !("portableVersion" in update))
      void update.close().catch(() => console.warn("[Meowcal] update resource close failed"));
  }

  private replacePending(update: CheckedUpdate | null): void {
    if (this.pending !== update) this.close(this.pending);
    this.pending = update;
    this.heldPercent = null;
  }

  cancelAutomatic(): void {
    if (this.inFlightCheck?.intent === "automatic") this.inFlightCheck.cancel();
  }

  dispose(): void {
    this.disposed = true;
    this.inFlightCheck?.cancel();
    this.replacePending(null);
  }

  async checkAutomatic(
    settings: AutoUpdateCheckSettings,
    clock: () => number = () => Date.now(),
  ): Promise<number | null> {
    const updates = window.TauriBridge.updates;
    if (
      this.disposed ||
      this.applying ||
      this.restartPending ||
      this.inFlightCheck ||
      window.TauriBridge.isBrowserMode() ||
      (!this.storeManaged && !this.portable && !updates)
    )
      return null;
    if (!shouldCheckForUpdatesAutomatically(settings, clock())) return null;
    const { count, atMs } = this.unanswered;
    const late = count > 0 ? clock() - atMs - updateRetryDelayMs(count) : 0;
    if (late < 0 && clock() >= atMs) return null;
    // Ticks were missed, so the PC slept. Its network may need a moment again.
    if (late > MISSED_TICKS_MS) this.unanswered.count = 0;
    return this.runAutomatic(clock);
  }

  private async runAutomatic(clock: () => number) {
    const checking = this.check("automatic");
    const attempt = this.inFlightCheck;
    await checking;
    if (this.disposed || !attempt || attempt.cancelled) return null;
    if (attempt.answered) return clock();
    this.unanswered = { count: this.unanswered.count + 1, atMs: clock() };
    return null;
  }

  /** The Store installs its own updates, and a portable copy downloads its ZIP in the browser. */
  private async openElsewhere(update: CheckedUpdate | null): Promise<void> {
    const store = update === STORE_UPDATE;
    if (this.disposed || this.applying || !update || store !== this.storeManaged) return;
    if (!store && !("portableVersion" in update)) return;
    this.applying = true;
    try {
      if (store) await window.TauriBridge.invoke("open_store_listing");
      else
        await window.TauriBridge.invoke("open_portable_update", {
          version: update.portableVersion,
        });
      if (!this.disposed) this.publish({ update: checkedStatus(update) });
    } catch {
      if (!this.disposed)
        this.publish({ update: { kind: "error", step: store ? "store" : "portable" } });
    } finally {
      this.applying = false;
    }
  }

  private async restart(updates: UpdatesApi): Promise<void> {
    this.restartPending = true;
    this.publish({ update: { kind: "restarting" } });
    try {
      await updates.restart();
    } catch {
      if (!this.disposed) this.publish({ update: { kind: "error", step: "restart" } });
    }
  }

  /**
   * Apply the update the last check found.
   *
   * The backend is quiesced first: the installer replaces files this app still
   * holds open, and on Windows it also ends this process, so anything that has
   * to happen before the handoff cannot wait for a shutdown event.
   *
   * `install` normally does not return - the process ends inside it. The
   * restart after it is for the case where it does.
   */
  async install(): Promise<void> {
    const updates = window.TauriBridge.updates;
    if (this.restartPending && updates && !this.disposed && !this.applying) {
      this.applying = true;
      try {
        await this.restart(updates);
      } finally {
        this.applying = false;
      }
      return;
    }
    if (this.remembered) {
      this.remembered = false;
      await this.check("manual");
    }
    const update = this.pending;
    if (this.storeManaged || this.portable) return this.openElsewhere(update);
    if (
      this.disposed ||
      this.applying ||
      this.inFlightCheck ||
      !updates ||
      !update ||
      update === STORE_UPDATE ||
      "portableVersion" in update
    )
      return;

    this.applying = true;
    // The installation owns this resource until its handoff finishes.
    const attempt = ++this.installAttempt;
    this.pending = null;
    this.publish({ update: { kind: "preparing" } });
    let progress: DownloadProgress | null = null;
    let downloaded = false;
    let settled = false;
    let failure: string | null = null;
    const publishInterrupted = (message: string) => {
      const status = interruptedUpdate(update.version, progress ?? NO_DOWNLOAD, message);
      this.heldPercent = status.percent;
      this.publish({ update: status });
    };
    try {
      if (this.disposed) return;
      await window.TauriBridge.invoke("prepare_for_update");
      if (this.disposed) return;
      // Capture stopped during the handoff, so the rest of the UI must not go
      // on claiming a session is live while the app is being replaced.
      this.publish({
        running: false,
        update: { kind: "downloading", version: update.version, percent: this.heldPercent },
      });
      progress = NO_DOWNLOAD;
      await update.install((event) => {
        if (this.disposed || settled || attempt !== this.installAttempt) return;
        // Events and the failure travel apart, so the last event can come second.
        if (failure !== null && (this.applying || this.pending !== update)) return;
        progress = advanceDownload(progress ?? NO_DOWNLOAD, event);
        if (failure !== null) return publishInterrupted(failure);
        downloaded ||= event.event === "Finished";
        const { version } = update;
        const percent = downloadPercent(progress);
        this.publish({
          update: downloaded
            ? { kind: "installing", version }
            : { kind: "downloading", version, percent },
        });
      });
      if (this.disposed) return;
      settled = true;
      await this.restart(updates);
    } catch (error) {
      if (this.disposed) return;
      const message = UpdateController.message(error);
      if (!progress) {
        this.pending = update;
        this.publish({ update: { kind: "error", step: "prepare" } });
      } else if (message === "UPDATE_UNVERIFIED") {
        this.failed = true;
        this.heldPercent = null;
        this.publish({ update: { kind: "error", step: "verify" } });
      } else if (downloaded || message === "UPDATE_INSTALL_FAILED") {
        this.pending = update;
        this.heldPercent = null;
        this.publish({ update: { kind: "error", step: "install" } });
      } else {
        // The native side holds what arrived, so the next try uses this update again.
        this.pending = update;
        failure = message;
        publishInterrupted(failure);
      }
    } finally {
      settled = failure === null;
      if (this.pending !== update) this.close(update);
      this.applying = false;
    }
  }
}
