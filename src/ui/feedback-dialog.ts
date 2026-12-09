import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { t } from "../i18n";
import { LocaleController } from "../i18n/lit-controller";
import { feedbackIssueUrl, type FeedbackPreview, type PreviewResult } from "./feedback-model";
import { showModalFrom } from "./motion";
import { feedbackFailure, needsFreshFeedbackId, postWithRetry } from "./feedback-retry";
import { DraftStorage } from "./feedback-draft-storage";
import { FeedbackDraft } from "./feedback-draft";
import { feedbackErrors, isFeedbackImage, pickAttachment } from "./feedback-files";
import {
  pendingFeedbackStatus,
  renderRecovery,
  renderFeedbackFooter,
  renderFeedbackHeader,
  type PendingFeedback,
} from "./feedback-recovery";
import { renderConfirm, renderPaneSwitch } from "./feedback-review";
import { renderFeedbackComposer, invalidFeedbackInput } from "./feedback-composer-view";
import "./feedback-history";
import type { FeedbackHistory } from "./feedback-history";
@customElement("meowcal-feedback")
export class FeedbackDialog extends LitElement {
  @property({ attribute: false }) logLevel = "basic";
  @state() private draft = new FeedbackDraft(null);
  @state() private preview: FeedbackPreview | null = null;
  @state() private loading = false;
  @state() private busy = false;
  @state() private sending = false;
  @state() private retrying = false;
  @state() private failedDelivery = false;
  @state() private priorAttempt: PendingFeedback | null = null;
  @state() private priorIssue = 0;
  @state() private draftNotice = false;
  @state() private restoring = false;
  private draftStorage = new DraftStorage(() => {
    this.draftNotice = true;
  });
  @state() private issue = 0;
  @state() private savedToHistory = false;
  @state() private copied = false;
  @state() private message = "";
  @state() private pane = "write";
  @state() private confirming = false;
  private pending = 0;
  private fileQueue = Promise.resolve();
  constructor() {
    super();
    new LocaleController(this);
  }
  protected createRenderRoot() {
    return this;
  }
  private get dialog() {
    return this.querySelector<HTMLDialogElement>(".feedback-dialog")!;
  }
  private get confirmDialog() {
    return this.querySelector<HTMLDialogElement>(".feedback-confirm");
  }
  private get issueUrl() {
    return feedbackIssueUrl(this.issue);
  }
  async open(code: string | null, preview: PreviewResult) {
    const origin = document.activeElement;
    this.draft.dispose();
    const draft = (this.draft = new FeedbackDraft(code));
    this.message = "";
    this.pane = "write";
    this.issue = this.priorIssue = 0;
    this.priorAttempt = null;
    this.draftNotice = this.savedToHistory = this.copied = false;
    this.restoring = true;
    this.sending = this.busy = this.confirming = this.retrying = this.failedDelivery = false;
    this.pending = 0;
    this.fileQueue = Promise.resolve();
    this.preview = null;
    this.loading = true;
    await this.updateComplete;
    if (draft !== this.draft) return;
    if (!this.dialog.open) showModalFrom(this.dialog, origin);
    const saved = this.draftStorage.read().catch(() => {
      if (draft === this.draft) this.draftNotice = true;
      return null;
    });
    const [result, restored, attempt] = await Promise.all([
      preview,
      saved,
      pendingFeedbackStatus(),
    ]);
    if (draft === this.draft) {
      if (restored) draft.restore(restored);
      this.priorAttempt = attempt;
      this.preview = result;
      this.loading = this.restoring = false;
    }
  }
  private clear() {
    void this.draftStorage.flush();
    this.querySelector<FeedbackHistory>("meowcal-feedback-history")?.dismiss();
    this.draft.dispose();
    this.draft = new FeedbackDraft(null);
    this.preview = null;
    this.confirming = false;
    this.dispatchEvent(new Event("feedback-closed"));
  }
  private edited() {
    this.draft.requestId = crypto.randomUUID();
    this.draftStorage.queue(this.draft);
    this.message = "";
    this.requestUpdate();
  }
  private discardDraft() {
    this.draft.dispose();
    this.draft = new FeedbackDraft(this.draft.faultCode);
    this.message = "";
    this.draftNotice = false;
    this.draftStorage.queue(null);
    void this.draftStorage.flush();
  }
  private recordReceipt(issueNumber: number, savedToHistory: boolean, currentDraft: boolean) {
    if (!Number.isSafeInteger(issueNumber) || issueNumber < 1) throw Error("FEEDBACK_PENDING");
    this.priorAttempt = null;
    if (currentDraft) {
      this.issue = issueNumber;
      this.savedToHistory = savedToHistory;
      this.draftStorage.queue(null);
      void this.draftStorage.flush();
    } else {
      this.priorIssue = issueNumber;
    }
  }
  private async retryPrevious() {
    const draft = this.draft;
    const attempt = this.priorAttempt;
    if (!attempt || this.sending || this.busy) return;
    this.sending = true;
    this.message = "";
    try {
      await this.draftStorage.flush();
      const { issueNumber, savedToHistory } = await postWithRetry(
        () =>
          window.TauriBridge.invoke<{ issueNumber: number; savedToHistory: boolean }>(
            "feedback_pending_retry",
            { id: attempt.id },
          ),
        () => {
          this.retrying = true;
        },
      );
      if (draft === this.draft) {
        this.recordReceipt(issueNumber, savedToHistory, attempt.id === draft.requestId);
      }
    } catch (error) {
      if (draft === this.draft) {
        const { code } = feedbackFailure(error);
        if (attempt.id === draft.requestId && needsFreshFeedbackId(code)) {
          draft.requestId = crypto.randomUUID();
          this.draftStorage.queue(draft);
          await this.draftStorage.flush();
        }
        this.priorAttempt = await pendingFeedbackStatus();
        this.error(code);
      }
    } finally {
      if (draft === this.draft) this.sending = this.retrying = false;
    }
  }
  private error(e: unknown) {
    this.message =
      feedbackErrors[e instanceof Error ? e.message : String(e)] ??
      "Feedback could not be sent. Your draft is still here.";
  }
  private changeFiles(action: () => Promise<void>) {
    if (this.issue || this.confirming || this.sending || this.restoring) return Promise.resolve();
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
    if (!this.preview || this.confirming || this.locked) return;
    if (this.priorAttempt) {
      this.error("FEEDBACK_PREVIOUS_PENDING");
      return;
    }
    const d = this.draft;
    const invalid = invalidFeedbackInput(d);
    if (invalid) {
      this.pane = "write";
      await this.updateComplete;
      const field = this.querySelector<HTMLInputElement>(invalid.selector)!;
      field.setCustomValidity(t(invalid.message));
      field.reportValidity();
      return;
    }
    try {
      d.check(this.preview);
    } catch (e) {
      this.error(e);
      return;
    }
    this.message = "";
    this.confirming = true;
    await this.updateComplete;
    if (this.confirmDialog) showModalFrom(this.confirmDialog, this.querySelector(".feedback-send"));
  }
  private cancel() {
    if (this.sending) return;
    this.confirmDialog?.close();
    this.confirming = this.failedDelivery = false;
    this.message = "";
  }
  private async post() {
    if (!this.preview || !this.confirming || this.sending || this.issue) return;
    const d = this.draft;
    const preview = this.preview;
    this.sending = true;
    this.retrying = this.failedDelivery = false;
    this.message = "";
    try {
      this.draftStorage.queue(d);
      await this.draftStorage.flush();
      const { issueNumber, savedToHistory } = await postWithRetry(
        () => d.send(preview),
        () => {
          if (d === this.draft) this.retrying = true;
        },
      );
      if (d !== this.draft) return;
      this.recordReceipt(issueNumber, savedToHistory, true);
      this.confirmDialog?.close();
      this.confirming = false;
      await this.updateComplete;
      this.querySelector<HTMLElement>(".feedback-receipt")?.focus();
    } catch (e) {
      if (d !== this.draft) return;
      const { code, temporary } = feedbackFailure(e);
      this.failedDelivery = temporary;
      if (needsFreshFeedbackId(code)) {
        d.requestId = crypto.randomUUID();
        this.draftStorage.queue(d);
      }
      this.priorAttempt = await pendingFeedbackStatus();
      this.error(code);
    } finally {
      if (d === this.draft) this.sending = this.retrying = false;
    }
  }
  private async openUrl(url: string) {
    try {
      await window.TauriBridge.invoke("plugin:opener|open_url", { url });
    } catch {
      this.message = "Could not open the link.";
    }
  }
  private async copy() {
    this.copied = await navigator.clipboard.writeText(this.issueUrl).then(
      () => true,
      () => false,
    );
    if (!this.copied) this.message = "Could not copy the link.";
  }
  private keydown(e: KeyboardEvent) {
    if (e.key === "Enter" && e.ctrlKey) {
      e.preventDefault();
      if (this.confirming) void this.post();
      else void this.review();
    }
  }
  private get locked() {
    return !!this.issue || this.sending || this.busy || this.restoring;
  }
  protected render() {
    const d = this.draft,
      p = this.preview,
      locked = this.locked;
    return html`<dialog
      class="feedback-dialog"
      aria-labelledby="feedback-heading"
      @close=${(e: Event) => e.target === this.dialog && this.clear()}
      @dragover=${(e: DragEvent) => e.dataTransfer?.types.includes("Files") && e.preventDefault()}
      @drop=${(e: DragEvent) => {
        if (e.dataTransfer?.files.length) {
          e.preventDefault();
          void this.add(Array.from(e.dataTransfer.files), false);
        }
      }}
      @keydown=${this.keydown}
      @cancel=${(e: Event) => this.sending && e.preventDefault()}
    >
      ${renderFeedbackHeader({
        sending: this.sending,
        issue: this.issue,
        savedToHistory: this.savedToHistory,
        copied: this.copied,
        close: () => this.dialog.close(),
        open: () => void this.openUrl(this.issueUrl),
        copy: () => void this.copy(),
      })}
      ${renderPaneSwitch(this.pane, (pane) => {
        this.pane = pane;
      })}
      ${
        !this.issue && !this.confirming
          ? renderRecovery(
              this.priorAttempt,
              this.priorIssue,
              this.draftNotice,
              locked,
              this.retrying,
              () => void this.retryPrevious(),
              (url) => void this.openUrl(url),
            )
          : nothing
      }
      ${renderFeedbackComposer({
        d,
        pane: this.pane,
        preview: p,
        locked,
        busy: this.busy,
        posted: !!this.issue,
        loading: this.loading,
        logLevel: this.logLevel,
        edited: () => this.edited(),
        add: (files, inline) => void this.add(files, inline),
        toggle: (file) =>
          void this.changeFiles(async () => {
            await d.toggle(file);
            if (d === this.draft) this.edited();
          }),
        showError: (error) => {
          this.error(error);
          this.requestUpdate();
        },
        open: (url) => void this.openUrl(url),
      })}
      ${renderFeedbackFooter({
        message: this.confirming ? "" : this.message,
        locked,
        canPost: !locked && !!p,
        basic: d.basic,
        canDiscard: !this.issue && !!(d.title || d.body || d.files.length),
        setBasic: (checked) => {
          d.basic = checked;
          this.edited();
        },
        discard: () => this.discardDraft(),
        review: () => void this.review(),
      })}
      ${
        this.confirming
          ? renderConfirm(
              d.publicCounts.images,
              d.publicCounts.files,
              d.encrypted,
              this.message,
              this.sending,
              this.retrying,
              this.failedDelivery,
              () => this.cancel(),
              () => void this.post(),
            )
          : nothing
      }
    </dialog>`;
  }
}
