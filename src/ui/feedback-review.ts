import { html, nothing } from "lit";
import { t } from "../i18n";
import type { Receipt } from "./feedback-delivery";
import type { FeedbackDraft } from "./feedback-draft";
import { renderMarkdown, publicText } from "./feedback-markdown";
import { feedbackTypes } from "./feedback-model";
import type { PostState } from "./feedback-posting";
import type { Report } from "./feedback-report";
import { icon } from "./icons";

const publicHeading = "Public · how it will look on GitHub";
const encryptedLine = (n: number) => t("Encrypted for maintainers only: {count}", { count: n });

export function renderPreview(
  draft: FeedbackDraft,
  version: string,
  windows: string,
  remove: (id: number, occurrence: number) => void,
  open: (url: string) => void,
  locked: boolean,
) {
  const { title, type, parsed, files, encrypted } = draft;
  const listed = files.filter(
    (f) =>
      !f.encrypted &&
      (!f.inline || parsed.referenced.has(f.id)) &&
      !(f.url && parsed.embedded.has(f.id)),
  );
  return html`<section class="feedback-preview" aria-labelledby="feedback-preview-heading">
    <h3 id="feedback-preview-heading">${t(publicHeading)}</h3>
    <article>
      <h2>${publicText(title.trim())}</h2>
      ${type ? html`<p class="feedback-type-label">${t("Label: {type}", { type: t(feedbackTypes[type]) })}</p>` : nothing}
      <div class="feedback-markdown">
        ${renderMarkdown(parsed.tokens, files, remove, open, locked)}
      </div>
      ${
        listed.length
          ? html`<h4>${t("Attachments")}</h4>
              <ul>
                ${listed.map((f) => html`<li><span class="feedback-file-link">${publicText(f.publicFile!.name)}</span> (${t("{size} bytes", { size: f.publicFile!.size })})</li>`)}
              </ul>`
          : nothing
      }
      ${version ? html`<p class="feedback-muted">${t("App version: {version} · {windows}", { version, windows })}</p>` : nothing}
    </article>
    ${encrypted ? html`<p class="feedback-private-count">${icon("shield")} ${encryptedLine(encrypted)}</p>` : nothing}
  </section>`;
}

interface Confirm {
  report: Report;
  earlier: boolean;
  state: PostState;
  message: string;
  cancel(): void;
  stop(): void;
  post(): void;
}

export function renderConfirm(v: Confirm) {
  const { report, state } = v;
  const { images, files } = report.publicCounts;
  const { encrypted } = report.identity;
  const checking = state === "checking";
  const sending = state === "sending" || state === "retrying" || checking;
  const answered = ["unconfirmed", "failed", "refused"].includes(state);
  const leave = sending ? v.stop : v.cancel;
  const progress = checking
    ? t("Checking whether your feedback was posted…")
    : state === "retrying"
      ? t("Not posted yet. Trying again…")
      : state === "sending"
        ? html`<span class="sr-only">${t("Posting…")}</span>`
        : "";
  return html`<dialog
    class="feedback-confirm"
    aria-labelledby="feedback-confirm-title"
    @cancel=${(e: Event) => {
      e.preventDefault();
      leave();
    }}
    @close=${v.cancel}
  >
    <header class="feedback-header">
      <span class="feedback-header-icon">${icon("feedback")}</span>
      <h2 id="feedback-confirm-title">
        ${t(v.earlier ? "Try the earlier version again?" : "Post this feedback?")}
      </h2>
    </header>
    <div class="feedback-confirm-body">
      <p>
        ${
          v.earlier
            ? t("If “{title}” did not arrive, it is posted now with its earlier text.", {
                title: publicText(report.content.title),
              })
            : t("Your title and body will be public on GitHub.")
        }
      </p>
      ${
        images || files
          ? html`<ul class="feedback-confirm-chips">
              ${images ? html`<li>${icon("image")}${t(images === 1 ? "{count} image" : "{count} images", { count: images })}</li>` : nothing}
              ${files ? html`<li>${icon("paperclip")}${t(files === 1 ? "{count} file" : "{count} files", { count: files })}</li>` : nothing}
            </ul>`
          : nothing
      }
      ${encrypted ? html`<p class="feedback-confirm-private">${icon("lock")}${encryptedLine(encrypted)}</p>` : nothing}
      <p role="status" class="feedback-confirm-status">${progress}</p>
      ${v.message ? html`<p role="alert" class="feedback-confirm-status ${state === "unconfirmed" ? "" : "failed"}">${t(v.message)}</p>` : nothing}
    </div>
    <footer>
      <button
        autofocus
        class="secondary-button compact"
        @click=${(e: MouseEvent) => {
          // The second click of a double-click on Stop would leave before the outcome is read.
          if (e.detail < 2) leave();
        }}
      >
        ${t(sending ? "Stop" : answered ? "Back" : "Cancel")}
      </button>
      ${
        state === "refused"
          ? nothing
          : html`<button class="primary-button compact" ?disabled=${sending} @click=${v.post}>
              ${sending ? html`${icon("spinner", "spin")}${t(checking ? "Checking…" : "Posting…")}` : t(answered ? "Try again" : "Post")}
            </button>`
      }
    </footer>
  </dialog>`;
}

export function renderReceipt(
  { issueNumber: issue, savedToHistory: saved }: Receipt,
  copied: boolean,
  open: () => void,
  copy: () => void,
) {
  return html`<div class="feedback-receipt" role="status" tabindex="-1">
    ${icon("check-circle")}
    <strong>${t("Posted as issue #{number}", { number: issue })}</strong>
    <button type="button" class="secondary-button compact" @click=${open}>${t("Open")}</button>
    <button type="button" class="secondary-button compact" @click=${copy}>
      ${t(copied ? "Copied" : "Copy link")}
    </button>
    <small class="feedback-receipt-history">
      ${t(saved ? "Saved to My feedback" : "Could not save to My feedback.")}
    </small>
  </div>`;
}

export function renderPaneSwitch(pane: string, select: (pane: string) => void) {
  return html`<div class="feedback-pane-switch" role="group" aria-label=${t("Feedback view")}>
    ${["write", "preview"].map(
      (choice) =>
        html`<button
          type="button"
          aria-pressed=${pane === choice}
          @click=${() => {
            select(choice);
          }}
        >
          ${t(choice === "write" ? "Write" : "Preview")}
        </button>`,
    )}
  </div>`;
}
