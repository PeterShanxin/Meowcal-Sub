import { html } from "lit";
import { t } from "../i18n";
import { FeedbackDraft } from "./feedback-draft";
import type { FeedbackPreview } from "./feedback-model";
import type { FeedbackPosting } from "./feedback-posting";
import { icon } from "./icons";

/** What one open form holds. It exists only in memory. */
export class FeedbackForm {
  readonly draft: FeedbackDraft;
  preview: FeedbackPreview | null = null;
  /** The form was closed while its confirmed report was on its way. */
  away = false;

  constructor(
    code: string | null,
    readonly posting: FeedbackPosting,
  ) {
    this.draft = new FeedbackDraft(code);
  }
}

/** Tells how a report ended whose form was already closed. */
export function renderOutcome({ posting }: FeedbackForm, view: () => void, dismiss: () => void) {
  const { receipt, state } = posting;
  const [tone, text] = receipt
    ? ["notice", t("Posted as issue #{number}", { number: receipt.issueNumber })]
    : state === "unconfirmed"
      ? ["warning", t("Could not confirm whether your feedback was posted.")]
      : ["error", t("Your feedback could not be posted.")];
  return html`<div class="toast ${tone}" role=${receipt ? "status" : "alert"}>
    ${icon(receipt ? "check-circle" : "alert")}
    <span class="toast-message">${text}</span>
    <button type="button" class="secondary-button" @click=${view}>${t("View")}</button>
    <button type="button" class="toast-dismiss" aria-label=${t("Dismiss")} @click=${dismiss}>
      ${icon("close")}
    </button>
  </div>`;
}
