import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { t } from "../i18n";
import { LocaleController } from "../i18n/lit-controller";
import { feedbackIssueUrl, type FeedbackPreview, type PreviewResult } from "./feedback-model";
import { icon } from "./icons";
import { showModalFrom } from "./motion";
import { DraftKeeper } from "./feedback-draft-keeper";
import { renderDraftNotice, renderFooter } from "./feedback-draft-view";
import { removeImageReference } from "./feedback-references";
import { invalidField, renderEditor, reportInvalid } from "./feedback-editor";
import { renderAttachments } from "./feedback-attachments";
import { feedbackError } from "./feedback-errors";
import { isFeedbackImage, pickAttachment } from "./feedback-files";
import { FeedbackPosting } from "./feedback-posting";
import type { Report } from "./feedback-report";
import { renderConfirm, renderPaneSwitch, renderPreview, renderReceipt } from "./feedback-review";
import "./feedback-history";
import type { FeedbackHistory } from "./feedback-history";

@customElement("meowcal-feedback")
export class FeedbackDialog extends LitElement {
  @property({ attribute: false }) logLevel = "basic";
  @state() private preview: FeedbackPreview | null = null;
  @state() private loading = false;
  @state() private busy = false;
  @state() private copied = false;
  @state() private message = "";
  @state() private pane = "write";
  private keeper = new DraftKeeper(this);
  private posting = new FeedbackPosting<Report>(this, {
    focus: (target) => {
      const strips = { receipt: ".feedback-receipt", earlier: ".feedback-draft-notice" };
      if (target === "receipt" || target === "earlier")
        this.querySelector<HTMLElement>(strips[target])?.focus();
      else {
        const buttons = this.confirmDialog?.querySelectorAll<HTMLElement>("footer button") ?? [];
        [...buttons].at(target === "stop" ? 0 : -1)?.focus();
      }
    },
    save: () => this.keeper.save(),
    posted: () => void this.keeper.posted(),
    received: () => this.received(),
  });
  private code: string | null = null;
  private opened: PreviewResult = Promise.resolve(null);
  private revision = 0;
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
  private get draft() {
    return this.keeper.draft;
  }
  private get dialog() {
    return this.querySelector<HTMLDialogElement>(".feedback-dialog")!;
  }
  private get confirmDialog() {
    return this.querySelector<HTMLDialogElement>(".feedback-confirm");
  }

  async open(code: string | null, preview: PreviewResult) {
    const origin = document.activeElement;
    const revision = ++this.revision;
    // A file that was added just before the form closed is still being read.
    if (this.pending) await this.fileQueue.then(() => void this.keeper.flush());
    if (revision !== this.revision) return;
    this.code = code;
    this.opened = preview;
    const restored = this.keeper.open(code);
    this.message = "";
    this.pane = "write";
    this.copied = this.busy = false;
    this.posting.reset();
    this.pending = 0;
    this.fileQueue = Promise.resolve();
    this.preview = null;
    this.loading = true;
    await this.updateComplete;
    if (revision !== this.revision) return;
    if (!this.dialog.open) showModalFrom(this.dialog, origin);
    const [result] = await Promise.all([preview, restored]);
    if (revision !== this.revision) return;
    this.preview = result;
    this.loading = false;
    if (!result) return;
    this.draft.begin(result);
    if (this.draft.notable?.receipt) this.received();
  }
  /** A receipt can arrive after the form closed or opened again. It may be for this very draft. */
  private received() {
    const { draft, preview, posting } = this;
    this.keeper.edited();
    if (!preview || posting.confirming || posting.receipt) return;
    if (draft.settled(preview)) posting.review(this.source());
  }
  /** The draft stays rendered until the close transition ends so the fading panel keeps its layout. */
  private async clearAfterClose() {
    const { revision, dialog } = this;
    // A file that is still being read belongs to the draft too.
    const files = this.fileQueue.then(() => this.keeper.flush());
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await Promise.allSettled(dialog.getAnimations().map((animation) => animation.finished));
    await files;
    if (revision === this.revision && !dialog.open) this.clear();
  }
  private clear() {
    this.querySelector<FeedbackHistory>("meowcal-feedback-history")?.dismiss();
    this.keeper.close();
    this.preview = null;
    this.posting.reset();
    this.dispatchEvent(new Event("feedback-closed"));
  }
  private edited() {
    this.message = "";
    this.keeper.edited();
    this.requestUpdate();
  }
  private async discard() {
    this.message = "";
    this.pane = "write";
    this.posting.reset();
    void this.keeper.discard(this.code);
    if (this.preview) this.draft.begin(this.preview);
    await this.updateComplete;
    this.querySelector<HTMLElement>(".feedback-fields select")?.focus();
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
    const invalid = invalidField(d);
    if (invalid) {
      this.pane = "write";
      await this.updateComplete;
      reportInvalid(this, invalid);
      return;
    }
    try {
      this.posting.review(this.source());
    } catch (e) {
      this.error(e);
      return;
    }
    this.message = "";
    await this.confirm(".feedback-send");
  }
  /** The current content of the draft. */
  private source() {
    const { draft, preview } = this;
    return {
      report: () => draft.report(preview!),
      refuse: (report: Report) => draft.refuse(report),
    };
  }
  private async confirm(origin: string) {
    await this.updateComplete;
    if (this.confirmDialog) showModalFrom(this.confirmDialog, this.querySelector(origin));
  }
  private async leaveConfirm() {
    this.posting.cancel();
    await this.updateComplete;
    // The button that opened the confirmation can be gone.
    if (document.activeElement === document.body)
      this.querySelector<HTMLElement>(".feedback-draft-notice")?.focus();
  }
  /** Look again for a report whose outcome is not known. */
  private async retry(report: Report, current: boolean) {
    const source = this.source();
    this.posting.review(current ? source : { ...source, report: () => report, earlier: true });
    await this.confirm(".feedback-draft-notice button");
    // The earlier text may no longer be what the reporter wants to publish, so that waits for a yes.
    if (current) void this.posting.post();
  }
  private async openUrl(url: string) {
    const opened = window.TauriBridge.invoke("plugin:opener|open_url", { url });
    await opened.catch(() => (this.message = "Could not open the link."));
  }
  private async copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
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
      report = d.notable,
      // Until the preview arrives, the content cannot be compared.
      current = !!report && (!p || d.matches(report, p)),
      { blocked } = this.keeper,
      locked = this.locked || this.busy || this.keeper.opening || blocked;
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
              () => void this.openUrl(feedbackIssueUrl(receipt.issueNumber)),
              () => void this.copy(feedbackIssueUrl(receipt.issueNumber)),
            )
          : renderDraftNotice({
              keeper: this.keeper,
              report,
              current,
              ready: !!p,
              busy: locked || !p,
              retry: () => void this.retry(report!, current),
              read: () => void this.open(this.code, this.opened),
              open: (issue) => void this.openUrl(feedbackIssueUrl(issue)),
            })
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
      ${renderFooter({
        draft: d,
        message: this.message,
        locked,
        ready: !!p,
        discardable: !receipt && (!d.empty || blocked || this.keeper.failed === "discard"),
        blocked,
        edited: () => this.edited(),
        discard: () => void this.discard(),
        post: () => void this.review(),
      })}
      ${
        confirming
          ? renderConfirm({
              report: this.posting.attempt!,
              state: this.posting.state,
              message: this.posting.message,
              earlier: this.posting.earlier,
              cancel: () => void this.leaveConfirm(),
              stop: () => this.posting.stop(),
              post: () => void this.posting.post(),
            })
          : nothing
      }
    </dialog>`;
  }
}
