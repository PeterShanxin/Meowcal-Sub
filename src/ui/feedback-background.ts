import { failure, isTemporary, type Receipt } from "./feedback-delivery";
import { FeedbackPosting } from "./feedback-posting";

/** A confirmed report that goes on without its form, until the reporter has seen how it ended. */
export interface BackgroundReport {
  readonly title: string;
  readonly posting: FeedbackPosting;
  /** Open its form again. A report from before a restart of the app has none. */
  view: (() => void) | null;
  /** The app shows no message while it waits. */
  quiet: boolean;
  /** Its copy is gone, so another try cannot succeed. */
  gone?: boolean;
  /** Clear its content. Nothing can post it any more. */
  drop(): void;
}

const ignore = () => {};

export class BackgroundReports {
  /** Counts the receipts, which also appear in My feedback. */
  posted = 0;
  private reports: BackgroundReport[] = [];

  /** `changed` is told about every change to the list or to a report. */
  constructor(private changed: () => void) {}

  /** The reports that are not posted, also those that wait for the reporter. */
  get waiting() {
    return this.reports.filter(({ posting }) => !posting.receipt);
  }
  /** The report that the app has a message for. How one ended comes before one that waits. */
  get news() {
    const ended = this.reports.find(({ posting }) => !posting.sending);
    return ended ?? this.reports.find(({ quiet, posting }) => !quiet && posting.retrying);
  }
  /** Whether a closed form is still needed. */
  holds(posting: FeedbackPosting) {
    return this.reports.some((report) => report.view && report.posting === posting);
  }
  /** Take over a report whose form closes. */
  add(report: Omit<BackgroundReport, "quiet">) {
    void this.follow({ ...report, quiet: true });
  }
  /** Go on with the confirmed reports that a closed app left behind. */
  async resume() {
    const { invoke } = window.TauriBridge;
    let left: Array<{ requestId: string; title: string }> | null;
    try {
      left = await invoke("feedback_pending");
    } catch {
      return;
    }
    for (const { requestId, title } of left ?? []) {
      const host = { requestUpdate: this.changed, updateComplete: Promise.resolve() };
      const posting = new FeedbackPosting(host, ignore);
      const drop = () =>
        void invoke("feedback_withdraw", { requestIds: [requestId] }).catch(ignore);
      const report: BackgroundReport = { title, posting, view: null, quiet: false, drop };
      const send = async () => {
        try {
          return await invoke<Receipt>("feedback_resume", { requestId });
        } catch (error) {
          report.gone = !isTemporary(failure(error).code);
          throw error;
        }
      };
      // The app may have closed after the receiver had posted it.
      const attempt = { requestId, unconfirmed: true };
      posting.review({ report: () => ({ attempt, send }), refuse: ignore });
      void posting.post();
      void this.follow(report);
    }
  }
  /** Stop trying. An upload that has already left can still arrive, and its receipt is shown. */
  async cancel(report: BackgroundReport) {
    const { posting } = report;
    posting.stop();
    report.view = null;
    this.dismiss(report);
    await posting.finished;
    if (posting.receipt) void this.follow(report);
    else report.drop();
  }
  /** Start another round of tries for a report without a form. */
  retry(report: BackgroundReport) {
    void report.posting.post();
    this.remove(report);
    void this.follow(report);
  }
  /** Clear the message of `report`, and its content once it has ended. */
  dismiss(report: BackgroundReport) {
    this.remove(report);
    report.drop();
  }
  hide(report: BackgroundReport) {
    report.quiet = true;
    this.changed();
  }
  remove(report: BackgroundReport) {
    this.reports = this.reports.filter((other) => other !== report);
    this.changed();
  }
  private async follow(report: BackgroundReport) {
    this.reports.push(report);
    this.changed();
    await report.posting.finished;
    if (report.posting.receipt) this.posted++;
    this.changed();
  }
}
