import { html, nothing } from "lit";
import { getLocale, t } from "../i18n";
import type { FeedbackDraft } from "./feedback-draft";
import type { DraftKeeper } from "./feedback-draft-keeper";
import { publicText } from "./feedback-markdown";
import type { Report } from "./feedback-report";

interface Notice {
  keeper: DraftKeeper;
  report: Report | undefined;
  /** The report still has the draft's content. */
  current: boolean;
  /** The app answers. In a plain browser there is no store to read. */
  ready: boolean;
  busy: boolean;
  retry(report: Report): void;
  read(): void;
  open(issue: number): void;
}

const failures = {
  load: "Could not restore your saved draft.",
  read: "Could not read your saved draft. Another program may be using it.",
  save: "Could not save the draft on this computer. Your latest changes will be lost when you close this form.",
  discard: "Could not delete the saved draft from this computer.",
};

/** What the form knows about the draft's past: where it came from and whether it was posted. */
export function renderDraftNotice(notice: Notice) {
  const { keeper, report, current, busy, retry, read, open } = notice;
  const { restored, diagnostics, missing } = keeper;
  const failed = keeper.failed === "load" && !notice.ready ? "" : keeper.failed;
  const lines = [
    restored && !current ? t("Restored your unposted draft.") : "",
    restored && diagnostics && !current
      ? t("Diagnostics are not saved with the draft. Select them again if you need them.")
      : "",
    missing.length
      ? t("Could not restore {names}. Add them again.", {
          names: new Intl.ListFormat(getLocale()).format(missing.map(publicText)),
        })
      : "",
  ].filter(Boolean);
  const outcome = report && describeReport(report, current, busy, retry, open);
  return html`<div class="feedback-draft-notice" role="status" tabindex="-1">
    ${
      failed
        ? html`<p class="failed">
            <span>${t(failures[failed])}</span>
            ${
              failed === "read"
                ? html`<button type="button" class="secondary-button compact" @click=${read}>
                    ${t("Try again")}
                  </button>`
                : nothing
            }
          </p>`
        : nothing
    }
    ${outcome ? html`<p>${outcome}</p>` : nothing} ${lines.map((line) => html`<p>${line}</p>`)}
  </div>`;
}

function describeReport(
  report: Report,
  current: boolean,
  busy: boolean,
  retry: Notice["retry"],
  open: Notice["open"],
) {
  const { receipt } = report;
  const text = receipt
    ? t("An earlier version was posted as issue #{number}.", { number: receipt.issueNumber })
    : current
      ? t("Could not confirm whether this feedback was posted.")
      : t("Could not confirm whether an earlier version was posted.");
  // Without its files, only a draft with the same content can send it.
  if (report.identity.incomplete && !current && !receipt) return html`<span>${text}</span>`;
  return html`<span>${text}</span>
    <button
      type="button"
      class="secondary-button compact"
      ?disabled=${busy && !receipt}
      @click=${() => {
        if (receipt) open(receipt.issueNumber);
        else retry(report);
      }}
    >
      ${t(receipt ? "Open" : "Try again")}
    </button>`;
}

interface Footer {
  draft: FeedbackDraft;
  message: string;
  locked: boolean;
  ready: boolean;
  /** Left out when there is nothing to discard. */
  discardable: boolean;
  blocked: boolean;
  edited(): void;
  discard(): void;
  post(): void;
}

export function renderFooter(v: Footer) {
  const { draft } = v;
  return html`<footer class="feedback-footer">
    ${v.message ? html`<p role="alert" class="feedback-error-text">${t(v.message)}</p>` : nothing}
    <div class="feedback-footer-row">
      <label class="feedback-basic"
        ><input
          type="checkbox"
          .checked=${draft.basic}
          ?disabled=${v.locked}
          @change=${(e: Event) => {
            draft.basic = (e.target as HTMLInputElement).checked;
            v.edited();
          }}
        />${t("Include app and Windows version")}</label
      >
      ${
        !v.discardable
          ? nothing
          : html`<button
              type="button"
              class="secondary-button compact"
              ?disabled=${v.locked && !v.blocked}
              @click=${v.discard}
            >
              ${t("Discard draft")}
            </button>`
      }
      <button
        type="button"
        class="primary-button compact feedback-send"
        ?disabled=${v.locked || !v.ready}
        @click=${v.post}
      >
        ${t("Post to GitHub")}
      </button>
    </div>
  </footer>`;
}
