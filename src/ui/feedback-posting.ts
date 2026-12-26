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

interface Host {
  requestUpdate(): void;
  readonly updateComplete: Promise<boolean>;
}

/** Owns the way from the confirmation dialog to the receipt. */
export class FeedbackPosting {
  confirming = false;
  state: PostState = "ready";
  message = "";
  receipt: Receipt | null = null;
  private source: Source | null = null;

  constructor(
    private host: Host,
    private focus: (target: "leave" | "answer" | "receipt") => void,
  ) {}

  get sending() {
    return ["sending", "retrying", "checking"].includes(this.state);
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

  /** Leave the confirmation. A post that is on its way goes on. */
  cancel() {
    if (this.sending) return;
    this.confirming = false;
    this.show("ready");
  }

  /** Post the reviewed content. Resolves with the receipt or once the last try has failed. */
  async post() {
    const source = this.source;
    if (!source || !this.confirming || this.sending || this.state === "refused") return;
    const { attempt, send } = source.report();
    this.show(attempt.unconfirmed ? "checking" : "sending");
    void this.focusAfterUpdate("leave");
    try {
      const receipt = await deliver({
        send: async () => {
          const receipt = await send();
          if (!Number.isSafeInteger(receipt.issueNumber) || receipt.issueNumber < 1)
            throw Error("FEEDBACK_PENDING");
          return receipt;
        },
        unconfirmed: attempt.unconfirmed,
        progress: (state) => this.show(state),
      });
      attempt.receipt = receipt;
      await this.posted(receipt);
    } catch (error) {
      const { code } = failure(error);
      attempt.unconfirmed = code === "FEEDBACK_PENDING";
      if (code === "FEEDBACK_DRAFT_CHANGED" || code === "FEEDBACK_DRAFT_EXPIRED")
        source.refuse(attempt);
      const state = canRetry(code) ? "failed" : "refused";
      this.show(attempt.unconfirmed ? "unconfirmed" : state, code);
      await this.focusAfterUpdate("answer");
    }
  }

  private async posted(receipt: Receipt) {
    this.receipt = receipt;
    this.confirming = false;
    this.show("ready");
    await this.focusAfterUpdate("receipt");
  }

  private async focusAfterUpdate(target: "leave" | "answer" | "receipt") {
    await this.host.updateComplete;
    this.focus(target);
  }

  private show(state: PostState, code?: string) {
    this.state = state;
    this.message = code ? feedbackError(code) : "";
    this.host.requestUpdate();
  }
}
