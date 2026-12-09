import { html, nothing } from "lit";
import { t } from "../i18n";
import { renderReceipt } from "./feedback-review";
import { icon } from "./icons";
import { feedbackIssueUrl } from "./feedback-model";

export interface PendingFeedback {
  id: string;
  title: string;
}

export function pendingFeedbackStatus() {
  return window.TauriBridge.invoke<PendingFeedback | null>("feedback_pending_status").catch(
    () => null,
  );
}

export function renderRecovery(
  pending: PendingFeedback | null,
  confirmed: number,
  storageUnavailable: boolean,
  locked: boolean,
  retrying: boolean,
  check: () => void,
  open: (url: string) => void,
) {
  return html`
    ${
      pending
        ? html`<div class="feedback-draft-status">
            <p role="status">
              ${t(retrying ? "Still trying to confirm your feedback…" : "A previous submission hasn’t been confirmed.")}
              <span class="feedback-pending-title">${pending.title}</span>
            </p>
            <button
              type="button"
              class="secondary-button compact"
              ?disabled=${locked}
              @click=${check}
            >
              ${t("Retry previous submission")}
            </button>
          </div>`
        : nothing
    }
    ${
      confirmed
        ? html`<p class="feedback-draft-status" role="status">
            <a
              href=${feedbackIssueUrl(confirmed)}
              @click=${(event: Event) => {
                event.preventDefault();
                open(feedbackIssueUrl(confirmed));
              }}
              >${t("Previous feedback confirmed: #{number}", { number: confirmed })}</a
            >
          </p>`
        : nothing
    }
    ${
      storageUnavailable
        ? html`<p class="feedback-draft-status" role="status">
            ${t("Couldn’t save or restore this draft on this computer.")}
          </p>`
        : nothing
    }
  `;
}

export function renderFeedbackFooter(options: {
  message: string;
  locked: boolean;
  canPost: boolean;
  basic: boolean;
  canDiscard: boolean;
  setBasic: (checked: boolean) => void;
  discard: () => void;
  review: () => void;
}) {
  return html`<footer class="feedback-footer">
    ${options.message ? html`<p role="alert" class="feedback-error-text">${t(options.message)}</p>` : nothing}
    <div class="feedback-footer-row">
      <label class="feedback-basic">
        <input
          type="checkbox"
          .checked=${options.basic}
          ?disabled=${options.locked}
          @change=${(event: Event) => options.setBasic((event.target as HTMLInputElement).checked)}
        />
        ${t("Include app version and Windows")}
      </label>
      ${
        options.canDiscard
          ? html`<button
              type="button"
              class="secondary-button compact"
              ?disabled=${options.locked}
              @click=${options.discard}
            >
              ${t("Discard draft")}
            </button>`
          : nothing
      }
      <button
        type="button"
        class="primary-button compact feedback-send"
        ?disabled=${!options.canPost}
        @click=${options.review}
      >
        ${t("Post to GitHub")}
      </button>
    </div>
  </footer>`;
}

export function renderFeedbackHeader(options: {
  sending: boolean;
  issue: number;
  savedToHistory: boolean;
  copied: boolean;
  close: () => void;
  open: () => void;
  copy: () => void;
}) {
  return html`
    <header class="feedback-header">
      <span class="feedback-header-icon">${icon("feedback")}</span>
      <h2 id="feedback-heading">${t("Feedback")}</h2>
      <meowcal-feedback-history></meowcal-feedback-history>
      <button
        type="button"
        class="toast-dismiss"
        aria-label=${t("Close")}
        ?disabled=${options.sending}
        @click=${options.close}
      >
        ${icon("close")}
      </button>
    </header>
    ${options.issue ? renderReceipt(options.issue, options.savedToHistory, options.copied, options.open, options.copy) : nothing}
  `;
}
