import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { repeat } from "lit/directives/repeat.js";
import { getLocale, t } from "../i18n";
import { LocaleController } from "../i18n/lit-controller";
import type { BackgroundReport } from "./feedback-background";
import { outcomeText } from "./feedback-message";
import { publicText } from "./feedback-markdown";
import { feedbackIssueUrl, feedbackTypes, type FeedbackType } from "./feedback-model";
import { icon } from "./icons";

interface HistoryRecord {
  issueNumber: number;
  title: string;
  type: FeedbackType;
  postedAt: number;
}

@customElement("meowcal-feedback-history")
export class FeedbackHistory extends LitElement {
  /** Confirmed reports that are not posted yet. */
  @property({ attribute: false }) waiting: BackgroundReport[] = [];
  /** Changes when one of them has been posted and is in the list. */
  @property({ attribute: false }) posted = 0;
  @property({ attribute: false }) cancel: (report: BackgroundReport) => void = () => {};
  @state() private records: HistoryRecord[] | null = null;
  @state() private removing = false;
  @state() private copied = 0;
  @state() private message = "";
  private loadRevision = 0;

  constructor() {
    super();
    new LocaleController(this);
  }

  protected createRenderRoot() {
    return this;
  }

  protected updated(changed: Map<PropertyKey, unknown>) {
    if (changed.get("posted") !== undefined && this.querySelector(":popover-open"))
      void this.load();
  }

  dismiss() {
    this.querySelector<HTMLElement>("[popover]:popover-open")?.hidePopover();
  }

  private onToggle(event: ToggleEvent) {
    if (event.newState === "open") {
      this.copied = 0;
      if (!this.removing) void this.load();
    }
  }

  private async load() {
    const revision = ++this.loadRevision;
    this.records = null;
    this.message = "";
    try {
      const records = await window.TauriBridge.invoke<HistoryRecord[]>("feedback_history_list");
      if (revision === this.loadRevision) this.records = records;
    } catch {
      if (revision === this.loadRevision) this.message = "Could not load My feedback.";
    }
  }

  private async open(issue: number) {
    this.message = "";
    try {
      await window.TauriBridge.invoke("plugin:opener|open_url", { url: feedbackIssueUrl(issue) });
    } catch {
      this.message = "Could not open the link.";
    }
  }

  private async copy(issue: number) {
    this.message = "";
    try {
      await navigator.clipboard.writeText(feedbackIssueUrl(issue));
      this.copied = issue;
    } catch {
      this.message = "Could not copy the link.";
    }
  }

  private async removeRecord(issue: number, button: HTMLButtonElement) {
    if (this.removing || !this.records) return;
    const index = this.records.findIndex((row) => row.issueNumber === issue);
    this.removing = true;
    this.message = "";
    try {
      const records = await window.TauriBridge.invoke<HistoryRecord[]>("feedback_history_remove", {
        issueNumber: issue,
      });
      const restoreFocus = document.activeElement === button;
      this.records = records;
      if (this.copied === issue) this.copied = 0;
      await this.updateComplete;
      if (restoreFocus && this.querySelector(":popover-open")) {
        const openButtons = this.querySelectorAll<HTMLButtonElement>(".feedback-history-open");
        (openButtons[Math.min(index, records.length - 1)] ?? this.querySelector("button"))?.focus();
      }
    } catch {
      this.message = "Could not remove this issue from My feedback.";
    } finally {
      this.removing = false;
    }
  }

  private renderWaiting(report: BackgroundReport) {
    const title = publicText(report.title);
    const cancel = () => {
      // Its button goes with the row.
      this.querySelector<HTMLElement>(".feedback-history-button")?.focus();
      this.cancel(report);
    };
    return html`<li>
      <div class="feedback-history-title"><strong title=${title}>${title}</strong></div>
      <div class="feedback-history-meta"><span role="status">${outcomeText(report)}</span></div>
      <div class="feedback-history-actions">
        <button type="button" @click=${cancel}>${t("Cancel posting")}</button>
      </div>
    </li>`;
  }

  protected render() {
    const dateFormat = new Intl.DateTimeFormat(getLocale(), { dateStyle: "medium" });
    return html`<button
        type="button"
        class="feedback-history-button"
        popovertarget="feedback-history"
      >
        ${icon("clock")} ${t("My feedback")}
      </button>
      <section
        id="feedback-history"
        class="feedback-history-popover"
        aria-label=${t("My feedback")}
        popover="auto"
        @toggle=${this.onToggle}
      >
        <p class="feedback-history-caption">${t("Saved on this computer only")}</p>
        ${this.message ? html`<p role="alert">${t(this.message)}</p>` : nothing}
        ${
          this.waiting.length > 0
            ? html`<ul class="feedback-history-waiting">
                ${repeat(
                  this.waiting,
                  (report) => report.posting,
                  (report) => this.renderWaiting(report),
                )}
              </ul>`
            : nothing
        }
        ${
          this.records === null
            ? this.message
              ? nothing
              : html`<p role="status">${t("Loading My feedback…")}</p>`
            : this.records.length === 0
              ? this.waiting.length > 0
                ? nothing
                : html`<p>${t("No feedback saved yet.")}</p>`
              : html`<ul>
                  ${repeat(
                    this.records,
                    (row) => row.issueNumber,
                    (row) => {
                      const date = new Date(row.postedAt);
                      const title = publicText(row.title);
                      return html`<li>
                        <div class="feedback-history-title">
                          <span>#${row.issueNumber}</span>
                          <strong title=${title}>${title}</strong>
                        </div>
                        <div class="feedback-history-meta">
                          <span>${t(feedbackTypes[row.type])}</span>
                          <time datetime=${date.toISOString()}>${dateFormat.format(date)}</time>
                        </div>
                        <div class="feedback-history-actions">
                          <button
                            type="button"
                            class="feedback-history-open"
                            @click=${() => void this.open(row.issueNumber)}
                          >
                            ${t("Open")}
                          </button>
                          <button type="button" @click=${() => void this.copy(row.issueNumber)}>
                            <span aria-live="polite"
                              >${t(this.copied === row.issueNumber ? "Copied" : "Copy link")}</span
                            >
                          </button>
                          <button
                            type="button"
                            aria-disabled=${this.removing}
                            @click=${(event: Event) => void this.removeRecord(row.issueNumber, event.currentTarget as HTMLButtonElement)}
                          >
                            ${t("Remove from list")}
                          </button>
                        </div>
                      </li>`;
                    },
                  )}
                </ul>`
        }
      </section>`;
  }
}
