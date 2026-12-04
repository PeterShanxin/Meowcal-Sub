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

const LATENCY_WINDOW = 5;
const PAIR_MS = 2400;
function hasRecoveryFailure(line: { warnings?: string[] }) {
  return line.warnings?.includes("local_engine: engine_recovery_failed") ?? false;
}

export class TranslationIsland {
  private visible = false;
  private notice?:
    | { kind: "preparing"; requestId: string; since: number }
    | { kind: "failed"; requestId: string; message: string };
  private session?: Session;
  private latestSession = 0;
  private latestActivity = -1;
  private latestLine: PipelinePosition | null = null;
  private startedAt = 0;
  private hasLine = false;
  private waiting = false;
  private captureFailed = false;
  private engineStopped = false;
  private interrupted = false;
  private totals: number[] = [];

  visibility(visible: boolean) {
    this.visible = visible;
    this.notice = undefined;
    this.session = undefined;
    this.hasLine = false;
    this.latestActivity = -1;
    this.latestLine = null;
    this.waiting = this.captureFailed = this.engineStopped = this.interrupted = false;
    this.totals = [];
  }

  prepare(requestId: string, now: number) {
    if (!this.visible) return;
    this.notice = { kind: "preparing", requestId, since: now };
  }

  fail(requestId: string, message: string) {
    if (this.notice?.requestId !== requestId || this.session) return;
    this.notice = { kind: "failed", requestId, message };
  }

  start(session: Session, now: number) {
    if (
      !this.visible ||
      session.sessionId <= this.latestSession ||
      (session.requestId != null && this.notice && this.notice.requestId !== session.requestId)
    )
      return;
    this.visibility(true);
    this.latestSession = session.sessionId;
    this.session = session;
    this.startedAt = now;
  }

  translation(line: Line) {
    if (
      !this.session ||
      line.sessionId !== this.session.sessionId ||
      !shouldAccept(this.latestLine, line)
    )
      return false;
    this.latestLine = position(line) ?? this.latestLine;
    if (line.displayState === "translated") {
      this.engineStopped = false;
      this.hasLine = true;
      if (typeof line.totalMs === "number" && Number.isFinite(line.totalMs) && line.totalMs >= 0) {
        this.totals.push(line.totalMs);
        if (this.totals.length > LATENCY_WINDOW) this.totals.shift();
      }
    } else if (line.displayState === "stopped") this.engineStopped = false;
    if (hasRecoveryFailure(line)) this.engineStopped = true;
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
    if (this.notice?.kind === "preparing") {
      const elapsed = Math.max(0, now - this.notice.since);
      return {
        kind: "preparing",
        requestId: this.notice.requestId,
        seconds: elapsed >= 3000 ? Math.floor(elapsed / 1000) : undefined,
        nextTick: elapsed < 3000 ? 3000 - elapsed : 1000 - (elapsed % 1000),
      } as const;
    }
    if (this.notice?.kind === "failed") return this.notice;
    if (!this.session) return { kind: "hidden" } as const;
    if (this.interrupted || this.captureFailed) return { kind: "interrupted" } as const;
    if (this.engineStopped) return { kind: "engineStopped" } as const;
    const remaining = this.startedAt + PAIR_MS - now;
    if (remaining > 0)
      return {
        kind: "started",
        source: this.session.sourceLanguage,
        target: this.session.targetLanguage,
        nextTick: remaining,
      } as const;
    if (this.waiting || !this.hasLine) return { kind: "waiting" } as const;
    if (faded) return { kind: "hidden" } as const;
    const sorted = [...this.totals].sort((a, b) => a - b);
    const mid = sorted.length / 2;
    const median = sorted.length
      ? (sorted[Math.ceil(mid) - 1] + sorted[Math.floor(mid)]) / 2
      : undefined;
    return { kind: "controls", latency: median } as const;
  }
}
