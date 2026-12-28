import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { t } from "../i18n";
import { LocaleController } from "../i18n/lit-controller";
import { feedbackIssueUrl, type PreviewResult } from "./feedback-model";
import { icon } from "./icons";
import { showModalFrom } from "./motion";
import { BackgroundReports, type BackgroundReport } from "./feedback-background";
import { FeedbackForm } from "./feedback-form";
import { renderFeedbackMessage } from "./feedback-message";
import { removeImageReference } from "./feedback-references";
import { invalidField, renderEditor, reportInvalid } from "./feedback-editor";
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
  @state() private form = this.newForm(null);
  @state() private loading = false;
  @state() private busy = false;
  @state() private copied = false;
  @state() private message = "";
  @state() private pane = "write";
  private background = new BackgroundReports(() => {
    this.requestUpdate();
    this.dispatchEvent(new Event("feedback-message"));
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
  protected firstUpdated() {
    void this.background.resume();
  }
  protected willUpdate() {
    // Closing returns the focus, which removing an open dialog does not.
    if (!this.posting.confirming) this.confirmDialog?.close();
  }
  private newForm(code: string | null): FeedbackForm {
    const form = new FeedbackForm(
      code,
      new FeedbackPosting(this, (target) => {
        // A closed form must not take the focus.
        if (form !== this.form || this.background.holds(form.posting)) return;
        const buttons = this.confirmDialog?.querySelectorAll<HTMLElement>("footer button") ?? [];
        if (target === "receipt") this.querySelector<HTMLElement>(".feedback-receipt")?.focus();
        else [...buttons].at(target === "leave" ? 0 : -1)?.focus();
      }),
    );
    return form;
  }
  private get draft() {
    return this.form.draft;
  }
  private get posting() {
    return this.form.posting;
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
    const form = this.newForm(code);
    this.loading = true;
    if (!(await this.show(form))) return;
    const result = await preview;
    if (form !== this.form) return;
    form.preview = result;
    // The record is kept until the reporter clears it.
    form.draft.selected = new Set(
      result?.materials.filter((item) => item.kind === "runtime").map((item) => item.id),
    );
    this.loading = false;
  }
  private async show(form: FeedbackForm) {
    const origin = document.activeElement;
    if (form !== this.form) this.release();
    this.form = form;
    this.message = "";
    this.pane = "write";
    this.copied = this.busy = false;
    this.pending = 0;
    this.fileQueue = Promise.resolve();
    await this.updateComplete;
    if (form !== this.form) return false;
    if (!this.dialog.open) showModalFrom(this.dialog, origin);
    return true;
  }
  /** The app shows this with its other messages. */
  renderMessage() {
    return renderFeedbackMessage(this.background, (url) => void this.openUrl(url));
  }
  /** Open the form as it was, with its receipt or the reason why it was not posted. */
  private async resume(form: FeedbackForm) {
    this.loading = false;
    this.dispatchEvent(new Event("feedback-resumed"));
    if ((await this.show(form)) && this.posting.confirming)
      showModalFrom(this.confirmDialog!, null);
  }
  /** Leave the confirmation. A report on its way goes on in the background without the form. */
  private leaveConfirm() {
    if (!this.dialog.open || !this.posting.confirming) return;
    if (!this.posting.sending) {
      this.posting.cancel();
      this.draft.withdraw();
      return;
    }
    const { form, posting, draft } = this;
    this.background.add({
      title: draft.title.trim(),
      posting,
      view: () => void this.resume(form),
      drop: () => draft.dispose(),
    });
    this.confirmDialog?.close();
    this.dialog.close();
  }
  /** The draft stays rendered until the close transition ends so the fading panel keeps its layout. */
  private async clearAfterClose() {
    const { form, dialog } = this;
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await Promise.allSettled(dialog.getAnimations().map((animation) => animation.finished));
    if (form === this.form && !dialog.open) this.clear();
  }
  private clear() {
    this.querySelector<FeedbackHistory>("meowcal-feedback-history")?.dismiss();
    this.release();
    this.form = this.newForm(null);
    this.dispatchEvent(new Event("feedback-closed"));
  }
  /** Content that is not on its way is gone once its form closes. */
  private release() {
    if (!this.background.holds(this.posting)) this.draft.dispose();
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
    const { preview } = this.form;
    if (!preview || this.busy || this.locked || this.posting.confirming) return;
    const d = this.draft;
    const invalid = invalidField(d);
    if (invalid) {
      this.pane = "write";
      await this.updateComplete;
      reportInvalid(this, invalid);
      return;
    }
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
    const heldButton = e.repeat && e.target instanceof HTMLButtonElement;
    if (e.key !== "Enter" || !(e.ctrlKey || heldButton)) return;
    e.preventDefault();
    if (!e.repeat) void (this.posting.confirming ? this.posting.post() : this.review());
  }

  protected render() {
    const d = this.draft,
      p = this.form.preview,
      { receipt, confirming } = this.posting,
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
    >
      <header class="feedback-header">
        <span class="feedback-header-icon">${icon("feedback")}</span>
        <h2 id="feedback-heading">${t("Feedback")}</h2>
        <meowcal-feedback-history
          .waiting=${this.background.waiting}
          .posted=${this.background.posted}
          .cancel=${(report: BackgroundReport) => void this.background.cancel(report)}
        ></meowcal-feedback-history>
        <button
          type="button"
          class="toast-dismiss"
          aria-label=${t("Close")}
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
              leave: () => this.leaveConfirm(),
              post: () => void this.posting.post(),
            })
          : nothing
      }
    </dialog>`;
  }
}
