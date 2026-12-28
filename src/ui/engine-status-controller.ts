import type { EngineStatus, UiSnapshot } from "./contracts";
import { errorMessage } from "./error-copy";
import { setupFailureCode } from "./setup-failure";
import { appProgramFailure } from "./store-repair";

function programStatus(error: unknown): EngineStatus | undefined {
  const message = errorMessage(error);
  if (appProgramFailure(message))
    return { phase: "error", supportCode: setupFailureCode(message), message };
}

const RECHECK_INTERVAL_MS = 1000;
const MAX_RECHECKS = 120;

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

  constructor(private readonly publish: (patch: Partial<UiSnapshot>) => void) {}

  async read(command: string, fallback: EngineStatus): Promise<EngineStatus> {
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
    if (this.current?.phase !== "busy") this.attempts = 0;
    this.current = engine;
    this.publish({ engine });
    if (engine?.phase === "busy") this.scheduleRecheck();
    else this.cancelTimer();
  }

  private scheduleRecheck(): void {
    if (this.disposed || this.timer !== null || this.checking || this.attempts >= MAX_RECHECKS)
      return;
    this.timer = window.setTimeout(() => {
      this.timer = null;
      void this.recheck();
    }, RECHECK_INTERVAL_MS);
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
        this.accept(failure ?? { ...this.current, phase: "error" });
        if (!failure) this.publish({ error: errorMessage(error) });
      }
    } finally {
      this.checking = false;
      if (this.current?.phase === "busy") this.scheduleRecheck();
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
    const ownsStart = () => !this.disposed && revision === this.revision && active();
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
        if (this.current?.phase === "busy") this.scheduleRecheck();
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
