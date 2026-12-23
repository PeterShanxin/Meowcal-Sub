import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { t } from "../i18n";
import { LocaleController } from "../i18n/lit-controller";
import { feedbackIssueUrl, type FeedbackPreview, type PreviewResult } from "./feedback-model";
import { icon } from "./icons";
import { showModalFrom } from "./motion";
import { FeedbackDraft } from "./feedback-draft";
import { removeImageReference } from "./feedback-references";
import { renderEditor } from "./feedback-editor";
import { renderAttachments } from "./feedback-attachments";
import { feedbackError } from "./feedback-errors";
import { isFeedbackImage, pickAttachment } from "./feedback-files";
import { FeedbackPosting } from "./feedback-posting";
import { renderConfirm, renderPaneSwitch, renderPreview, renderReceipt } from "./feedback-review";
import "./feedback-history";
import type { FeedbackHistory } from "./feedback-history";

@customElement("meowcal-feedback")
export class FeedbackDialog extends LitElement {
  @property({ attribute: false }) logLevel = "basic";
  @state() private draft = new FeedbackDraft(null);
  @state() private preview: FeedbackPreview | null = null;
  @state() private loading = false;
  @state() private busy = false;
  @state() private copied = false;
  @state() private message = "";
  @state() private pane = "write";
  private posting = new FeedbackPosting(this, (target) => {
    const buttons = [...(this.confirmDialog?.querySelectorAll<HTMLElement>("footer button") ?? [])];
    if (target === "receipt") this.querySelector<HTMLElement>(".feedback-receipt")?.focus();
    else buttons.at(target === "stop" ? 0 : -1)?.focus();
  });
  private pending = 0;
  private fileQueue = Promise.resolve();

  constructor() {
    super();
    new LocaleController(this);
  }
  protected createRenderRoot() {
    return this;
  }
  protected willUpdate() {
    // Closing returns the focus, which removing an open dialog does not.
    if (!this.posting.confirming) this.confirmDialog?.close();
  }
  private get dialog() {
    return this.querySelector<HTMLDialogElement>(".feedback-dialog")!;
  }
  private get confirmDialog() {
    return this.querySelector<HTMLDialogElement>(".feedback-confirm");
  }
  private get issueUrl() {
    return feedbackIssueUrl(this.posting.receipt?.issueNumber ?? 0);
  }

  async open(code: string | null, preview: PreviewResult) {
    const origin = document.activeElement;
    this.draft.dispose();
    const draft = (this.draft = new FeedbackDraft(code));
    this.message = "";
    this.pane = "write";
    this.copied = this.busy = false;
    this.posting.reset();
    this.pending = 0;
    this.fileQueue = Promise.resolve();
    this.preview = null;
    this.loading = true;
    await this.updateComplete;
    if (draft !== this.draft) return;
    if (!this.dialog.open) showModalFrom(this.dialog, origin);
    const result = await preview;
    if (draft === this.draft) {
      this.preview = result;
      // The record is kept until the reporter clears it.
      draft.selected = new Set(
        result?.materials.filter((item) => item.kind === "runtime").map((item) => item.id),
      );
      this.loading = false;
    }
  }
  /** The draft stays rendered until the close transition ends so the fading panel keeps its layout. */
  private async clearAfterClose() {
    const draft = this.draft;
    const dialog = this.dialog;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await Promise.allSettled(dialog.getAnimations().map((animation) => animation.finished));
    if (draft === this.draft && !dialog.open) this.clear();
  }
  private clear() {
    this.querySelector<FeedbackHistory>("meowcal-feedback-history")?.dismiss();
    this.draft.dispose();
    this.draft = new FeedbackDraft(null);
    this.preview = null;
    this.posting.reset();
    this.dispatchEvent(new Event("feedback-closed"));
  }
  private edited() {
    this.message = "";
    this.requestUpdate();
  }
  private error(e: unknown) {
    this.message = feedbackError(e);
  }
  private get locked() {
    return !!this.posting.receipt || this.posting.sending;
  }
  private changeFiles(action: () => Promise<void>) {
    if (this.locked || this.posting.confirming) return Promise.resolve();
    const draft = this.draft;
    this.pending++;
    this.busy = true;
    this.message = "";
    this.fileQueue = this.fileQueue
      .then(action)
      .catch((e: unknown) => {
        if (this.draft === draft) this.error(e);
      })
      .finally(() => {
        if (this.draft === draft && --this.pending === 0) this.busy = false;
      });
    return this.fileQueue;
  }
  private async add(files: File[] | undefined, body: boolean) {
    const draft = this.draft;
    const input = this.querySelector("textarea")!;
    await this.changeFiles(async () => {
      if (!files) {
        const file = await pickAttachment();
        files = file ? [file] : [];
      }
      for (const file of files) {
        if (draft !== this.draft) return;
        const inline = body && (await isFeedbackImage(file));
        const next = await draft.add(file, inline, input.selectionStart, input.selectionEnd);
        if (draft !== this.draft) return;
        this.edited();
        if (inline) {
          await this.updateComplete;
          input.setSelectionRange(next, next);
        }
      }
    });
    await this.updateComplete;
    if (body && draft === this.draft) input.focus();
  }
  private async review() {
    if (!this.preview || this.busy || this.locked || this.posting.confirming) return;
    const d = this.draft;
    const invalid = !d.type
      ? "select"
      : !d.title.trim() || [...d.title.trim()].length > 120 || /\p{Cc}/u.test(d.title)
        ? 'input[name="issue-title"]'
        : !d.body.trim() || [...d.body.trim()].length > 10000
          ? "textarea"
          : "";
    if (invalid) {
      this.pane = "write";
      await this.updateComplete;
      const field = this.querySelector<HTMLInputElement>(invalid)!;
      field.setCustomValidity(
        invalid === "textarea"
          ? t(
              d.body.trim()
                ? "Use at most 10,000 characters in the body."
                : "Describe what happened before sending.",
            )
          : invalid === "select"
            ? t("Choose a type")
            : t("Enter a title of 1–120 characters without control characters."),
      );
      field.reportValidity();
      return;
    }
    const preview = this.preview;
    try {
      this.posting.review({
        report: () => d.report(preview),
        refuse: (attempt) => d.refuse(attempt),
      });
    } catch (e) {
      this.error(e);
      return;
    }
    this.message = "";
    await this.updateComplete;
    if (this.confirmDialog) showModalFrom(this.confirmDialog, this.querySelector(".feedback-send"));
  }
  private async openUrl(url: string) {
    try {
      await window.TauriBridge.invoke("plugin:opener|open_url", { url });
    } catch {
      this.message = "Could not open the link.";
    }
  }
  private async copy() {
    try {
      await navigator.clipboard.writeText(this.issueUrl);
      this.copied = true;
    } catch {
      this.message = "Could not copy the link.";
    }
  }
  private keydown(e: KeyboardEvent) {
    if (e.key === "Enter" && e.ctrlKey) {
      e.preventDefault();
      if (this.posting.confirming) void this.posting.post();
      else void this.review();
    }
  }

  protected render() {
    const d = this.draft,
      p = this.preview,
      { receipt, sending, confirming } = this.posting,
      locked = this.locked || this.busy;
    return html`<dialog
      class="feedback-dialog"
      aria-labelledby="feedback-heading"
      @close=${(e: Event) => {
        if (e.target === this.dialog) void this.clearAfterClose();
      }}
      @dragover=${(e: DragEvent) => {
        if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
      }}
      @drop=${(e: DragEvent) => {
        if (e.dataTransfer?.files.length) {
          e.preventDefault();
          void this.add(Array.from(e.dataTransfer.files), false);
        }
      }}
      @keydown=${this.keydown}
      @cancel=${(e: Event) => {
        if (sending) e.preventDefault();
      }}
    >
      <header class="feedback-header">
        <span class="feedback-header-icon">${icon("feedback")}</span>
        <h2 id="feedback-heading">${t("Feedback")}</h2>
        <meowcal-feedback-history></meowcal-feedback-history>
        <button
          type="button"
          class="toast-dismiss"
          aria-label=${t("Close")}
          ?disabled=${sending}
          @click=${() => this.dialog.close()}
        >
          ${icon("close")}
        </button>
      </header>
      ${
        receipt
          ? renderReceipt(
              receipt,
              this.copied,
              () => void this.openUrl(this.issueUrl),
              () => void this.copy(),
            )
          : nothing
      }
      ${renderPaneSwitch(this.pane, (pane) => {
        this.pane = pane;
      })}
      <div class="feedback-columns" data-pane=${this.pane}>
        <fieldset
          class="feedback-fields"
          ?disabled=${locked}
          @input=${(e: Event) => (e.target as HTMLInputElement).setCustomValidity?.("")}
        >
          ${renderEditor(
            d,
            () => this.edited(),
            (files, body) => void this.add(files, body),
          )}
          ${
            p
              ? renderAttachments({
                  busy: this.busy,
                  posted: !!receipt,
                  files: d.files,
                  preview: p,
                  type: d.type,
                  selected: d.selected,
                  logLevel: this.logLevel,
                  pick: () => void this.add(undefined, false),
                  toggle: (f) =>
                    void this.changeFiles(async () => {
                      await d.toggle(f);
                      if (d === this.draft) this.edited();
                    }),
                  remove: (f) => {
                    d.remove(f);
                    this.edited();
                  },
                  select: (id, checked) => {
                    try {
                      d.select(id, checked);
                      this.edited();
                    } catch (e) {
                      this.error(e);
                      this.requestUpdate();
                    }
                  },
                })
              : html`<p role="status" class="feedback-muted">
                  ${t(this.loading ? "Preparing local preview…" : "The local preview is unavailable. Reopen feedback in the Windows app.")}
                </p>`
          }
        </fieldset>
        ${renderPreview(
          d,
          d.basic ? (p?.version ?? "") : "",
          p?.windows ?? "",
          (id, occurrence) => {
            d.body = removeImageReference(d.body, id, occurrence);
            this.edited();
          },
          (url) => void this.openUrl(url),
          locked,
        )}
      </div>
      <footer class="feedback-footer">
        ${this.message ? html`<p role="alert" class="feedback-error-text">${t(this.message)}</p>` : nothing}
        <div class="feedback-footer-row">
          <label class="feedback-basic"
            ><input
              type="checkbox"
              .checked=${d.basic}
              ?disabled=${locked}
              @change=${(e: Event) => {
                d.basic = (e.target as HTMLInputElement).checked;
                this.edited();
              }}
            />${t("Include app and Windows version")}</label
          >
          <button
            type="button"
            class="primary-button compact feedback-send"
            ?disabled=${locked || !p}
            @click=${this.review}
          >
            ${t("Post to GitHub")}
          </button>
        </div>
      </footer>
      ${
        confirming
          ? renderConfirm({
              ...d.publicCounts,
              encrypted: d.encrypted,
              state: this.posting.state,
              message: this.posting.message,
              cancel: () => this.posting.cancel(),
              stop: () => this.posting.stop(),
              post: () => void this.posting.post(),
            })
          : nothing
      }
    </dialog>`;
  }
}
