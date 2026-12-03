import { position, shouldAccept, type PipelinePosition } from "./pipeline-update";
type Session = {
  sessionId: number;
  sourceLanguage: string;
  targetLanguage: string;
  requestId?: string | null;
};
type Position = { sessionId: number; captureId: number };
type Line = Position & {
  updateId?: number;
  displayState: string;
  totalMs?: number;
  warnings?: string[];
};

export class TranslationIsland {
  private visible = false;
  private request?: string;
  private phase: "hidden" | "preparing" | "waiting" | "failed" = "hidden";
  private session?: Session;
  private latestSession = 0;
  private latestActivity = -1;
  private latestLine: PipelinePosition | null = null;
  private preparedAt = 0;
  private firstLineAt?: number;
  private waiting = false;
  private captureFailed = false;
  private engineStopped = false;
  private interrupted = false;
  private totals: number[] = [];
  private message = "";

  visibility(visible: boolean) {
    this.visible = visible;
    this.phase = "hidden";
    this.request = this.session = undefined;
    this.firstLineAt = undefined;
    this.latestActivity = -1;
    this.latestLine = null;
    this.waiting = this.captureFailed = this.engineStopped = this.interrupted = false;
    this.totals = [];
  }

  prepare(requestId: string, now: number) {
    if (!this.visible) return;
    this.request = requestId;
    this.phase = "preparing";
    this.preparedAt = now;
  }

  decide(proceed: boolean, requestId = this.request) {
    if (!requestId || requestId !== this.request || this.phase !== "preparing") return;
    this.phase = proceed ? "waiting" : "hidden";
    if (!proceed) this.request = undefined;
    return { requestId, decision: proceed ? "start" : "cancel" };
  }

  fail(requestId: string, message: string) {
    if (this.request !== requestId || this.session) return;
    this.phase = "failed";
    this.message = message;
    return { requestId, decision: "failed" };
  }

  start(session: Session) {
    if (
      !this.visible ||
      session.sessionId <= this.latestSession ||
      this.request !== (session.requestId ?? undefined)
    )
      return;
    this.visibility(true);
    this.latestSession = session.sessionId;
    this.session = session;
    this.phase = "waiting";
  }

  translation(line: Line, now: number) {
    if (
      !this.session ||
      line.sessionId !== this.session.sessionId ||
      !shouldAccept(this.latestLine, line)
    )
      return false;
    this.latestLine = position(line) ?? this.latestLine;
    if (line.displayState === "translated") {
      this.engineStopped = false;
      this.firstLineAt ??= now;
      if (typeof line.totalMs === "number" && Number.isFinite(line.totalMs) && line.totalMs >= 0) {
        this.totals.push(line.totalMs);
        if (this.totals.length > 5) this.totals.shift();
      }
    } else if (line.displayState === "stopped") this.engineStopped = false;
    if (line.warnings?.includes("local_engine: engine_recovery_failed")) this.engineStopped = true;
    return true;
  }

  activity(report: Position & { state: string }) {
    if (
      !this.session ||
      report.sessionId !== this.session.sessionId ||
      !Number.isSafeInteger(report.captureId) ||
      report.captureId <= this.latestActivity ||
      !["active", "waiting"].includes(report.state)
    )
      return;
    this.latestActivity = report.captureId;
    this.waiting = report.state === "waiting";
    this.captureFailed = false;
  }

  canAdjustRegion() {
    return Boolean(this.session) && !this.interrupted;
  }

  capture(isError: boolean) {
    if (this.session && isError) this.captureFailed = true;
  }
  interrupt(sessionId: number) {
    if (this.session?.sessionId === sessionId) this.interrupted = true;
  }

  view(now: number, faded = false) {
    if (this.phase === "preparing") {
      const elapsed = Math.max(0, now - this.preparedAt);
      return {
        kind: "preparing",
        seconds: elapsed >= 3000 ? Math.floor(elapsed / 1000) : undefined,
        nextTick: elapsed < 3000 ? 3000 - elapsed : 1000 - (elapsed % 1000),
      } as const;
    }
    if (this.phase === "failed") return { kind: "failed", message: this.message } as const;
    if (this.phase === "hidden") return { kind: "hidden" } as const;
    if (this.interrupted || this.captureFailed) return { kind: "interrupted" } as const;
    if (this.engineStopped) return { kind: "engineStopped" } as const;
    if (this.waiting || this.firstLineAt === undefined || !this.session)
      return { kind: "waiting" } as const;
    const remaining = this.firstLineAt + 2400 - now;
    if (remaining > 0)
      return {
        kind: "started",
        source: this.session.sourceLanguage,
        target: this.session.targetLanguage,
        nextTick: remaining,
      } as const;
    if (faded) return { kind: "hidden" } as const;
    const sorted = [...this.totals].sort((a, b) => a - b);
    const mid = sorted.length / 2;
    const median = sorted.length
      ? (sorted[Math.ceil(mid) - 1] + sorted[Math.floor(mid)]) / 2
      : undefined;
    return { kind: "controls", latency: median } as const;
  }
}
