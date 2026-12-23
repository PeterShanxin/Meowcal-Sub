import type { ReactiveController, ReactiveControllerHost } from "lit";
import { deliver, failure, type DeliveryProgress, type Receipt } from "./feedback-delivery";
import { canRetry, feedbackError } from "./feedback-errors";

/** One frozen report and what is known about it. */
export interface Attempt {
  /** A try is on its way. If the app closes now, nobody knows its outcome. */
  sending: boolean;
  /** The receiver may have posted this content. */
  unconfirmed: boolean;
  receipt?: Receipt;
  send(): Promise<Receipt>;
}

/** Equal content keeps one attempt, so sending it again cannot create a second issue. */
export class Attempts<T extends Attempt> {
  private known = new Map<string, T>();

  get all() {
    return [...this.known.values()];
  }
  of(parts: unknown[], create: () => T): T {
    const attempt = this.find(parts) ?? create();
    this.add(parts, attempt);
    return attempt;
  }
  find(parts: unknown[]) {
    return this.known.get(JSON.stringify(parts));
  }
  add(parts: unknown[], attempt: T) {
    this.known.set(JSON.stringify(parts), attempt);
  }
  /** The receiver refused this attempt and did not post its content. */
  refuse(attempt: Attempt) {
    for (const [content, known] of this.known) if (known === attempt) this.known.delete(content);
  }
}

/** Where a reviewed post stands. After `refused`, the same report would fail again. */
export type PostState =
  "ready" | "sending" | DeliveryProgress | "unconfirmed" | "failed" | "refused";

interface Source<T extends Attempt> {
  /** The attempt for the current content. Throws when the content cannot be sent. */
  report(): T;
  refuse(attempt: T): void;
  /** The draft has changed since this attempt, so its outcome says nothing about the draft. */
  earlier?: boolean;
}

interface Hooks {
  focus(target: "stop" | "answer" | "receipt" | "earlier"): void;
  /** Save what is known about the attempts. Never rejects. */
  save(): Promise<void>;
  /** The current content is posted. */
  posted(): void;
  /** A receipt arrived that nobody waited for. */
  received(): void;
}

/** Owns the way from the confirmation dialog to the receipt. */
export class FeedbackPosting<T extends Attempt> implements ReactiveController {
  confirming = false;
  state: PostState = "ready";
  message = "";
  receipt: Receipt | null = null;
  /** The confirmation is about an earlier version of the draft. */
  get earlier() {
    return !!this.source?.earlier;
  }
  /** The attempt that the confirmation is about. */
  attempt: T | null = null;
  private source: Source<T> | null = null;
  private stopper = new AbortController();

  constructor(
    private host: ReactiveControllerHost,
    private hooks: Hooks,
  ) {
    host.addController(this);
  }
  hostConnected() {}

  get sending() {
    return ["sending", "retrying", "checking"].includes(this.state);
  }

  reset() {
    this.stopper.abort();
    this.source = this.attempt = null;
    this.receipt = null;
    this.confirming = false;
    this.show("ready");
  }

  /** Ask for confirmation. Content that may already be posted offers another check instead. */
  review(source: Source<T>) {
    const attempt = source.report();
    this.source = source;
    this.attempt = attempt;
    if (attempt.receipt) {
      void this.posted(attempt.receipt);
      return;
    }
    this.confirming = true;
    if (attempt.unconfirmed) this.show("unconfirmed", "FEEDBACK_PENDING");
    else this.show("ready");
  }

  /** Leave the confirmation. A try that is on its way can still bring the receipt. */
  cancel() {
    this.stopper.abort();
    this.confirming = false;
    this.show("ready");
  }

  /** Stop waiting and show what is known. */
  stop() {
    this.stopper.abort();
  }

  async post() {
    const source = this.source;
    if (!source || !this.confirming || this.sending || this.receipt) return;
    if (this.state === "refused") return;
    const attempt = (this.attempt = source.report());
    if (attempt.receipt) return this.posted(attempt.receipt);
    const stopper = (this.stopper = new AbortController());
    const waiting = () => this.confirming && this.stopper === stopper;
    this.show(attempt.unconfirmed ? "checking" : "sending");
    void this.focusAfterUpdate("stop");
    try {
      attempt.sending = true;
      await Promise.race([
        this.hooks.save(),
        new Promise((resolve) => stopper.signal.addEventListener("abort", resolve)),
      ]);
      // Nothing has left the computer yet.
      if (stopper.signal.aborted) throw Error(attempt.unconfirmed ? "FEEDBACK_PENDING" : "");
      await deliver({
        send: async () => {
          const receipt = await attempt.send();
          if (!Number.isSafeInteger(receipt.issueNumber) || receipt.issueNumber < 1)
            throw Error("FEEDBACK_PENDING");
          attempt.receipt = receipt;
          if (!this.receipt && this.showing(attempt)) {
            // This receipt can come from an earlier try while a later one still waits.
            if (this.stopper !== stopper) this.stopper.abort();
            await this.posted(receipt);
          } else {
            this.hooks.received();
            this.host.requestUpdate();
          }
          return receipt;
        },
        unconfirmed: attempt.unconfirmed,
        progress: (state) => {
          if (waiting()) this.show(state);
        },
        stop: stopper.signal,
      });
    } catch (error) {
      const { code } = failure(error);
      attempt.unconfirmed = code === "FEEDBACK_PENDING";
      attempt.sending = false;
      const refused = code === "FEEDBACK_DRAFT_CHANGED" || code === "FEEDBACK_DRAFT_EXPIRED";
      if (refused) source.refuse(attempt);
      void this.hooks.save();
      if (!waiting()) return;
      if (refused && !source.earlier) this.attempt = source.report();
      if (!code) this.show("ready");
      else if (attempt.unconfirmed) this.show("unconfirmed", code);
      else if (refused && source.earlier) this.show("refused", "FEEDBACK_EARLIER_NOT_POSTED");
      else this.show(canRetry(code) ? "failed" : "refused", code);
      await this.focusAfterUpdate("answer");
    }
  }

  private showing(attempt: T) {
    try {
      return this.source?.report() === attempt;
    } catch {
      return false;
    }
  }

  private async posted(receipt: Receipt) {
    const earlier = this.source?.earlier;
    const waited = this.confirming;
    this.confirming = false;
    if (earlier) void this.hooks.save();
    else {
      this.receipt = receipt;
      this.hooks.posted();
    }
    this.show("ready");
    // Someone who went on writing keeps the focus.
    if (waited || !earlier) await this.focusAfterUpdate(earlier ? "earlier" : "receipt");
  }

  private async focusAfterUpdate(target: Parameters<Hooks["focus"]>[0]) {
    await this.host.updateComplete;
    this.hooks.focus(target);
  }

  private show(state: PostState, code?: string) {
    this.state = state;
    this.message = code ? feedbackError(code) : "";
    this.host.requestUpdate();
  }
}
