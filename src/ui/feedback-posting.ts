import type { ReactiveController, ReactiveControllerHost } from "lit";
import { deliver, failure, type DeliveryProgress, type Receipt } from "./feedback-delivery";
import { canRetry, feedbackError } from "./feedback-errors";

export interface Attempt {
  requestId: string;
  /** The receiver may have posted this content. */
  unconfirmed: boolean;
  receipt?: Receipt;
}

/** Equal content keeps one request ID, so sending it again cannot create a second issue. */
export class Attempts {
  private known = new Map<string, Attempt>();

  of(parts: unknown[]): Attempt {
    const content = JSON.stringify(parts);
    let attempt = this.known.get(content);
    if (!attempt) {
      attempt = { requestId: crypto.randomUUID(), unconfirmed: false };
      this.known.set(content, attempt);
    }
    return attempt;
  }
  /** The receiver refused this request ID and did not post its content. */
  refuse(attempt: Attempt) {
    for (const [content, known] of this.known) if (known === attempt) this.known.delete(content);
  }
}

export interface Report {
  readonly attempt: Attempt;
  send(): Promise<Receipt>;
}

/** Where a reviewed post stands. After `refused`, the same report would fail again. */
export type PostState =
  "ready" | "sending" | DeliveryProgress | "unconfirmed" | "failed" | "refused";

interface Source {
  /** The current content. Throws when it cannot be sent. */
  report(): Report;
  refuse(attempt: Attempt): void;
}

/** Owns the way from the confirmation dialog to the receipt. */
export class FeedbackPosting implements ReactiveController {
  confirming = false;
  state: PostState = "ready";
  message = "";
  receipt: Receipt | null = null;
  private source: Source | null = null;
  private stopper = new AbortController();

  constructor(
    private host: ReactiveControllerHost,
    private focus: (target: "stop" | "answer" | "receipt") => void,
  ) {
    host.addController(this);
  }
  hostConnected() {}

  get sending() {
    return ["sending", "retrying", "checking"].includes(this.state);
  }

  reset() {
    this.stopper.abort();
    this.source = null;
    this.receipt = null;
    this.confirming = false;
    this.show("ready");
  }

  /** Ask for confirmation. Content that may already be posted offers another check instead. */
  review(source: Source) {
    const { attempt } = source.report();
    this.source = source;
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
    const { attempt, send } = source.report();
    if (attempt.receipt) return this.posted(attempt.receipt);
    const stopper = (this.stopper = new AbortController());
    const waiting = () => this.confirming && this.stopper === stopper;
    this.show(attempt.unconfirmed ? "checking" : "sending");
    void this.focusAfterUpdate("stop");
    try {
      await deliver({
        send: async () => {
          const receipt = await send();
          if (!Number.isSafeInteger(receipt.issueNumber) || receipt.issueNumber < 1)
            throw Error("FEEDBACK_PENDING");
          attempt.receipt = receipt;
          if (!this.receipt && this.showing(attempt)) {
            // This receipt can come from an earlier try while a later one still waits.
            if (this.stopper !== stopper) this.stopper.abort();
            await this.posted(receipt);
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
      if (code === "FEEDBACK_DRAFT_CHANGED" || code === "FEEDBACK_DRAFT_EXPIRED")
        source.refuse(attempt);
      if (!waiting()) return;
      const state = canRetry(code) ? "failed" : "refused";
      this.show(attempt.unconfirmed ? "unconfirmed" : state, code);
      await this.focusAfterUpdate("answer");
    }
  }

  private showing(attempt: Attempt) {
    try {
      return this.source?.report().attempt === attempt;
    } catch {
      return false;
    }
  }

  private async posted(receipt: Receipt) {
    this.receipt = receipt;
    this.confirming = false;
    this.show("ready");
    await this.focusAfterUpdate("receipt");
  }

  private async focusAfterUpdate(target: "stop" | "answer" | "receipt") {
    await this.host.updateComplete;
    this.focus(target);
  }

  private show(state: PostState, code?: string) {
    this.state = state;
    this.message = code ? feedbackError(code) : "";
    this.host.requestUpdate();
  }
}
