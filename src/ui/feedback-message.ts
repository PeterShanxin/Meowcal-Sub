import { html, nothing } from "lit";
import { t } from "../i18n";
import type { BackgroundReport, BackgroundReports } from "./feedback-background";
import { feedbackIssueUrl } from "./feedback-model";
import { icon } from "./icons";

interface Message {
  kind: "waiting" | "notice" | "warning" | "error";
  text: string;
  action?: [label: string, run: () => void];
  dismiss(): void;
}

/** How a report in the background ended, or that one from before a restart still waits. */
export function renderFeedbackMessage(reports: BackgroundReports, openUrl: (url: string) => void) {
  const report = reports.news;
  if (!report) return nothing;
  if (!report.posting.sending) return render(ended(report, reports, openUrl));
  return render({
    kind: "waiting",
    text: t("Checking whether your feedback was posted…"),
    action: [t("Cancel posting"), () => void reports.cancel(report)],
    dismiss: () => reports.hide(report),
  });
}

/** Where a report stands that has no receipt. */
export function outcomeText({ posting }: BackgroundReport) {
  if (posting.sending) return t("Posting…");
  return posting.state === "unconfirmed"
    ? t("Could not confirm whether your feedback was posted.")
    : t("Your feedback could not be posted.");
}

function ended(
  report: BackgroundReport,
  reports: BackgroundReports,
  openUrl: (url: string) => void,
): Message {
  const { view } = report;
  const { receipt, state } = report.posting;
  const dismiss = () => reports.dismiss(report);
  const reopen: Message["action"] = view
    ? [t("View"), () => (reports.remove(report), view())]
    : undefined;
  if (receipt) {
    const { issueNumber: number } = receipt;
    return {
      kind: "notice",
      text: t("Posted as issue #{number}", { number }),
      action: reopen ?? [t("Open"), () => openUrl(feedbackIssueUrl(number))],
      dismiss,
    };
  }
  const retry: Message["action"] =
    state === "refused" || report.gone ? undefined : [t("Try again"), () => reports.retry(report)];
  return {
    kind: state === "unconfirmed" ? "warning" : "error",
    text: outcomeText(report),
    action: reopen ?? retry,
    dismiss,
  };
}

function render({ kind, text, action, dismiss }: Message) {
  const urgent = kind === "warning" || kind === "error";
  return html`<div
    class="toast ${kind === "waiting" ? "notice" : kind}"
    role=${urgent ? "alert" : "status"}
  >
    ${kind === "waiting" ? icon("spinner", "spin") : icon(urgent ? "alert" : "check-circle")}
    <span class="toast-message">${text}</span>
    ${action ? html`<button type="button" class="secondary-button" @click=${action[1]}>${action[0]}</button>` : nothing}
    <button type="button" class="toast-dismiss" aria-label=${t("Dismiss")} @click=${dismiss}>
      ${icon("close")}
    </button>
  </div>`;
}
