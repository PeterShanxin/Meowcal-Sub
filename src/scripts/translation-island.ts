import { IslandRecovery, type RecoveryEvent } from "./island-recovery";
import type { OcrEngine } from "../ui/contracts";
import { samePair, type LanguagePair } from "../ui/languages";
import { position, shouldAccept, type PipelinePosition } from "./pipeline-update";
import { sameRect, type Area } from "./area-layout";
export type Session = {
  sessionId: number;
  sourceLanguage: string;
  targetLanguage: string;
  requestId?: string | null;
  ocrEngine: OcrEngine;
  recognition?: import("../ui/contracts").SessionRecognition;
};
type Position = { sessionId: number; captureId: number };
type Line = Position & {
  areaId?: number;
  updateId?: number;
  displayState: string;
  totalMs?: number;
  acceleration?: string;
  warnings?: string[];
  slow?: boolean;
};
export type Acceleration = "cpu" | "gpu" | "npu";
const ACCELERATIONS: readonly string[] = ["cpu", "gpu", "npu"];

/** Something Meowcal noticed about an area that the user may want to act on. */
export type AreaSuggestion =
  | { kind: "repeatedDelete"; region: { x: number; y: number; width: number; height: number } }
  | { kind: "quietArea"; id: number };

const LATENCY_WINDOW = 5;
/** A suggestion leaves on its own; it never waits for an answer. */
const SUGGESTION_MS = 12_000;
/** Slow lines among the last LATENCY_WINDOW that turn the island into a notice. */
const SLOW_LINES = 2;
const PAIR_MS = 2400;
/** How long the search for a first area shows its spinner. After that the
 * backend looks less often too, and a spinner that never stops keeps the
 * whole overlay redrawing. */
const EAGER_MS = 30_000;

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
  private captureFailed: false | "capture" | "recognition" = false;
  private recovery = new IslandRecovery();
  private interrupted = false;
  private totals: number[] = [];
  private slowness: boolean[] = [];
  private acceleration?: Acceleration;
  private panel: "picker" | "style" | null = null;
  private panelFaded = false;
  private changed = false;
  private areaCount: number | null = null;
  private drawn: Area[] = [];
  private read = new Set<number>();
  private autoFind = false;
  private emptySince: number | undefined;
  private suggestion?: { value: AreaSuggestion; until: number };
  private pending?: LanguagePair;
  private editGeneration = 0;
  private applying = false;
  changeError: unknown = null;

  openPicker(now: number) {
    if (!["controls", "slow", "waiting"].includes(this.view(now).kind)) return;
    this.panel = "picker";
    this.changeError = "";
  }

  /** Subtitle style opens wherever the island shows its gear. */
  openStyle(now: number) {
    const kind = this.view(now).kind;
    if (
      ["started", "controls", "slow", "waiting", "finding", "noAreas", "recovering"].includes(kind)
    )
      this.panel = "style";
  }

  closePanel() {
    this.panel = null;
  }

  /** How many subtitle areas the session has, and whether Meowcal looks for more. */
  areas(count: number, autoFind: boolean, now: number, drawn: Area[] = []) {
    this.areaCount = count;
    for (const old of this.drawn) {
      const next = drawn.find((area) => area.id === old.id);
      if (next && sameRect(old, next)) continue;
      this.read.delete(old.id);
      this.resumeArea(old.id);
    }
    this.drawn = drawn;
    this.autoFind = autoFind;
    this.emptySince = count === 0 && autoFind ? (this.emptySince ?? now) : undefined;
    if (count === 0 && this.suggestion?.value.kind === "quietArea") this.dismissSuggestion();
  }

  private waitingRedraw() {
    const id = this.drawn[0]?.id;
    return this.waiting && !this.autoFind && this.areaCount === 1 && this.read.has(id)
      ? id
      : undefined;
  }

  suggest(value: AreaSuggestion, now: number, sessionId = this.session?.sessionId) {
    if (sessionId !== this.session?.sessionId) return;
    if (
      value.kind === "quietArea" &&
      this.areaCount !== null &&
      (this.waitingRedraw() === value.id || !this.drawn.some((area) => area.id === value.id))
    )
      return;
    if (this.session && !this.interrupted) this.suggestion = { value, until: now + SUGGESTION_MS };
  }

  private resumeArea(id: number) {
    const question = this.suggestion?.value;
    if (question?.kind === "quietArea" && question.id === id) this.dismissSuggestion();
  }

  dismissSuggestion() {
    this.suggestion = undefined;
  }

  frameFade(faded: boolean) {
    if (!faded) this.panelFaded = false;
    else if (this.panel) {
      this.panelFaded = true;
      this.closePanel();
    }
  }

  takeFlash() {
    const flash = this.changed;
    this.changed = false;
    return flash;
  }

  pair() {
    if (this.pending) return this.pending;
    if (!this.session) return undefined;
    const { sourceLanguage, targetLanguage } = this.session;
    return { sourceLanguage, targetLanguage };
  }

  get sessionId() {
    return this.session?.sessionId;
  }

  get targetLanguage() {
    return this.session?.targetLanguage;
  }

  replace(session: Session) {
    if (!this.session || session.sessionId <= this.latestSession || this.interrupted) return false;
    this.latestSession = session.sessionId;
    this.session = session;
    this.latestActivity = -1;
    this.latestLine = null;
    this.read.clear();
    this.dismissSuggestion();
    this.totals = [];
    this.slowness = [];
    this.acceleration = undefined;
    // A switch from the waiting face still needs its first new subtitle.
    this.hasLine = this.hasLine && !this.waiting;
    this.waiting = this.captureFailed = false;
    this.recovery.reset();
    this.changed = true;
    return true;
  }

  async choose(
    pair: LanguagePair,
    apply: (id: number, pair: LanguagePair) => Promise<Session>,
    onCommit: (session: Session) => void,
    render: () => void,
  ) {
    if (!this.session || this.panel !== "picker" || this.interrupted) return;
    this.pending = pair;
    this.changeError = "";
    render();
    if (this.applying) return;
    const generation = this.editGeneration;
    this.applying = true;
    try {
      while (this.pending && generation === this.editGeneration && !this.interrupted) {
        const next: LanguagePair = this.pending;
        if (!samePair(next, this.session)) {
          try {
            const result = await apply(this.session.sessionId, next);
            if (generation !== this.editGeneration) return;
            onCommit(result);
          } catch (error) {
            if (generation !== this.editGeneration) return;
            if (next === this.pending || this.interrupted)
              this.changeError = error instanceof Error ? error.message : error;
          }
        }
        if (next === this.pending || this.interrupted) this.pending = undefined;
      }
    } finally {
      if (generation === this.editGeneration) {
        this.applying = false;
        render();
      }
    }
  }

  visibility(visible: boolean) {
    ++this.editGeneration;
    this.panelFaded = this.applying = this.changed = false;
    this.panel = null;
    this.pending = undefined;
    this.changeError = "";
    this.visible = visible;
    this.notice = undefined;
    this.session = undefined;
    this.hasLine = false;
    this.read.clear();
    this.latestActivity = -1;
    this.latestLine = null;
    this.waiting = this.captureFailed = this.interrupted = false;
    this.recovery.reset();
    this.totals = [];
    this.slowness = [];
    this.acceleration = undefined;
    this.suggestion = undefined;
  }

  prepare(requestId: string, now: number) {
    if (!this.visible || this.session) return false;
    this.notice = { kind: "preparing", requestId, since: now };
    return true;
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
    this.emptySince = this.areaCount === 0 && this.autoFind ? now : undefined;
  }

  engine(event: RecoveryEvent, render: () => void) {
    if (this.session?.sessionId === event.sessionId && !this.interrupted)
      this.recovery.update(event.state, render);
  }

  translation(line: Line) {
    if (
      !this.session ||
      this.interrupted ||
      (this.pending && !samePair(this.pending, this.session)) ||
      line.sessionId !== this.session.sessionId ||
      !shouldAccept(this.latestLine, line)
    )
      return false;
    this.latestLine = position(line) ?? this.latestLine;
    this.recovery.line(line);
    if (line.displayState === "translated") {
      const id = line.areaId ?? (this.areaCount === 1 ? this.drawn[0]?.id : undefined);
      if (id !== undefined) {
        this.read.add(id);
        this.resumeArea(id);
      }
      this.hasLine = true;
      if (typeof line.totalMs === "number" && Number.isFinite(line.totalMs) && line.totalMs >= 0) {
        this.totals.push(line.totalMs);
        if (this.totals.length > LATENCY_WINDOW) this.totals.shift();
      }
      if (line.acceleration && ACCELERATIONS.includes(line.acceleration))
        this.acceleration = line.acceleration as Acceleration;
      this.noteSpeed(line.slow === true);
    } else if (line.displayState === "engineSlow") this.noteSpeed(true);
    return true;
  }

  private noteSpeed(slow: boolean) {
    this.slowness.push(slow);
    if (this.slowness.length > LATENCY_WINDOW) this.slowness.shift();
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
    if (!this.waiting && this.areaCount === 1 && this.suggestion?.value.kind === "quietArea")
      this.dismissSuggestion();
    this.captureFailed = false;
  }

  canAdjustRegion() {
    return Boolean(this.session) && !this.interrupted;
  }

  capture(isError: boolean, sessionId = this.session?.sessionId, faultCode?: string) {
    if (this.session?.sessionId === sessionId && isError)
      this.captureFailed =
        faultCode === "OCR_FAILED" || faultCode === "OCR_INIT_FAILED" ? "recognition" : "capture";
  }
  interrupt(sessionId: number) {
    if (this.session?.sessionId !== sessionId) return false;
    this.interrupted = true;
    this.closePanel();
    return true;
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
    if (this.captureFailed === "recognition") return { kind: "interrupted", repair: true } as const;
    if (this.interrupted || this.captureFailed) return { kind: "interrupted" } as const;
    if (this.recovery.kind === "engineStopped") return { kind: "engineStopped" } as const;
    if (this.recovery.kind && (!this.panel || faded)) return { kind: "recovering" } as const;
    if (this.panel === "style" && !faded) return { kind: "style" } as const;
    const remaining = this.startedAt + PAIR_MS - now;
    if (remaining > 0)
      return {
        kind: "started",
        source: this.session.sourceLanguage,
        target: this.session.targetLanguage,
        nextTick: remaining,
      } as const;
    if (this.panel === "picker" && !faded)
      return {
        kind: "picker",
        ocrEngine: this.session.ocrEngine,
        recognition: this.session.recognition,
      } as const;
    if (this.suggestion && this.suggestion.until > now)
      return {
        kind: "suggestion",
        suggestion: this.suggestion.value,
        redrawId:
          this.suggestion.value.kind === "quietArea" && !this.autoFind
            ? this.suggestion.value.id
            : undefined,
        nextTick: this.suggestion.until - now,
      } as const;
    // With no area there is nothing to wait at, so say what is going on.
    if (this.areaCount === 0) {
      if (!this.autoFind) return { kind: "noAreas" } as const;
      const left = (this.emptySince ?? this.startedAt) + EAGER_MS - now;
      return { kind: "finding", eager: left > 0, nextTick: left > 0 ? left : undefined } as const;
    }
    if (faded && this.panelFaded) return { kind: "hidden" } as const;
    // Lines that keep timing out before the first one lands are slow too.
    const slow = this.slowness.filter(Boolean).length >= SLOW_LINES;
    if (this.waiting || (!this.hasLine && !slow))
      return {
        kind: "waiting",
        redrawId: this.waitingRedraw(),
        source: this.session.sourceLanguage,
        target: this.session.targetLanguage,
      } as const;
    // A slow computer stays visible when the frame fades, as a notice only.
    if (faded && !slow) return { kind: "hidden" } as const;
    const sorted = [...this.totals].sort((a, b) => a - b);
    const mid = sorted.length / 2;
    const median = sorted.length
      ? (sorted[Math.ceil(mid) - 1] + sorted[Math.floor(mid)]) / 2
      : undefined;
    const controls = {
      source: this.session.sourceLanguage,
      target: this.session.targetLanguage,
      latency: median,
      acceleration: this.acceleration,
    };
    if (slow) return { kind: "slow", ...controls, compact: faded } as const;
    return { kind: "controls", ...controls } as const;
  }
}
