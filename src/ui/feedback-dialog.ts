import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { t } from "../i18n";
import { LocaleController } from "../i18n/lit-controller";
import {
  feedbackTypes,
  type FeedbackType,
  type FeedbackPreview,
  type PreviewResult,
} from "./feedback-model";
import { materialAdvice, renderDiagnostics, renderMaterials } from "./feedback-materials";
import { icon } from "./icons";

const sendErrors: Record<string, string> = {
  FEEDBACK_NOT_CONFIGURED: "Feedback delivery is unavailable in this build.",
  FEEDBACK_TOO_LARGE: "The selected materials are too large. Remove an item and send again.",
  FEEDBACK_RATE_LIMITED: "Too many reports were sent recently. Please try again later.",
  FEEDBACK_OFFLINE: "The service did not confirm delivery. Check your connection and send again.",
  FEEDBACK_PENDING: "The service did not confirm delivery. Check your connection and send again.",
};

@customElement("meowcal-feedback")
export class FeedbackDialog extends LitElement {
  @property({ attribute: false }) logLevel = "basic";
  @state() private type: FeedbackType | "" = "";
  @state() private description = "";
  @state() private issueTitle = "";
  @state() private basic = false;
  @state() private reviewing = false;
  @state() private preview: FeedbackPreview | null = null;
  @state() private loading = false;
  @state() private expanded = false;
  @state() private selected = new Set<string>();
  @state() private sending = false;
  @state() private issue = 0;
  @state() private message = "";
  private requestId = "";
  private generation = 0;

  constructor() {
    super();
    new LocaleController(this);
  }
  protected createRenderRoot() {
    return this;
  }

  async open(faultCode: string | null, preview: PreviewResult): Promise<void> {
    const generation = ++this.generation;
    this.type = faultCode?.startsWith("OCR_") ? "ocr" : faultCode !== null ? "error" : "";
    this.description = "";
    this.issueTitle = "";
    this.basic = false;
    this.reviewing = false;
    this.selected = new Set();
    this.expanded = false;
    this.sending = false;
    this.issue = 0;
    this.message = "";
    this.preview = null;
    this.requestId = crypto.randomUUID();
    this.loading = true;
    await this.updateComplete;
    if (generation !== this.generation) return;
    const dialog = this.querySelector("dialog")!;
    dialog.querySelector("textarea")?.setCustomValidity("");
    if (!dialog.open) dialog.showModal();
    const result = await preview;
    if (generation !== this.generation) return;
    this.loading = false;
    this.preview = result;
  }

  private close() {
    if (!this.sending) this.querySelector("dialog")?.close();
  }

  private clearPreview() {
    ++this.generation;
    this.description = "";
    this.issueTitle = "";
    this.basic = false;
    this.reviewing = false;
    this.preview = null;
    this.selected = new Set();
    this.dispatchEvent(new Event("feedback-closed"));
  }

  private edited() {
    this.message = "";
    this.requestId = crypto.randomUUID();
  }

  private selectMaterial(id: string, checked: boolean) {
    const selected = new Set(this.selected);
    if (checked) selected.add(id);
    else selected.delete(id);
    this.selected = selected;
    this.edited();
  }

  private async send(event: SubmitEvent) {
    event.preventDefault();
    if (!this.type || !this.preview || this.sending || this.issue) return;
    if (!this.reviewing && !this.issueTitle.trim()) {
      const input = this.querySelector<HTMLInputElement>('input[name="issue-title"]')!;
      input.setCustomValidity(t("Add a title before continuing."));
      input.reportValidity();
      return;
    }
    if (!this.reviewing && !this.description.trim()) {
      const input = this.querySelector("textarea")!;
      input.setCustomValidity(t("Describe what happened before sending."));
      input.reportValidity();
      return;
    }
    if (!this.reviewing) {
      this.reviewing = true;
      await this.updateComplete;
      this.querySelector<HTMLElement>("#feedback-public-preview")?.focus();
      return;
    }
    this.sending = true;
    this.message = "";
    const generation = this.generation;
    try {
      const { issueNumber } = await window.TauriBridge.invoke<{ issueNumber: number }>(
        "feedback_send",
        {
          request: {
            requestId: this.requestId,
            snapshotId: this.preview.snapshotId,
            type: this.type,
            description: this.description.trim(),
            publicReport: { title: this.issueTitle.trim(), basic: this.basic },
            materialIds: [...this.selected],
          },
        },
      );
      if (!Number.isSafeInteger(issueNumber) || issueNumber < 1) throw Error("FEEDBACK_PENDING");
      if (this.generation === generation) {
        this.issue = issueNumber;
        this.preview = null;
        this.description = "";
        this.selected = new Set();
      }
    } catch (error) {
      const code = error instanceof Error ? error.message : String(error);
      this.message = sendErrors[code] ?? "Feedback could not be sent. Your draft is still here.";
    } finally {
      this.sending = false;
    }
  }

  private async backToDraft() {
    this.reviewing = false;
    this.message = "";
    await this.updateComplete;
    this.querySelector<HTMLInputElement>('input[name="issue-title"]')?.focus();
  }

  private renderPublicPreview(preview: FeedbackPreview) {
    return html`
      <section class="feedback-review-panel" aria-labelledby="feedback-public-preview">
        <h3 id="feedback-public-preview" tabindex="-1">${t("Public on GitHub")}</h3>
        <p class="feedback-muted">
          ${t("Anyone can read this. Remove personal details before posting.")}
        </p>
        <strong>${this.issueTitle.trim()}</strong>
        <p class="feedback-public-description">${this.description.trim()}</p>
        ${this.basic ? html`<p class="feedback-muted">${t("App version: {version} · Windows", { version: preview.version })}</p>` : nothing}
      </section>
      <section class="feedback-review-panel" aria-labelledby="feedback-private-preview">
        <h3 id="feedback-private-preview">
          ${icon("shield")} ${t("Encrypted for maintainers only")}
        </h3>
        ${
          this.selected.size
            ? html`<ul>
                  ${preview.materials.filter((item) => this.selected.has(item.id)).map((item) => html`<li>${t(item.label)}</li>`)}
                </ul>
                <p class="feedback-muted">
                  ${t("Selected files and session diagnostics are encrypted and stored privately. GitHub links to maintainer access.")}
                </p>`
            : html`<p class="feedback-muted">${t("No private attachments selected.")}</p>`
        }
      </section>
    `;
  }

  protected render() {
    const preview = this.preview;
    return html`<dialog
      class="feedback-dialog"
      aria-labelledby="feedback-heading"
      @close=${this.clearPreview}
      @cancel=${(e: Event) => {
        if (this.sending) e.preventDefault();
      }}
    >
      <header class="feedback-header">
        <span class="feedback-header-icon">${icon("feedback")}</span>
        <h2 id="feedback-heading">${t("Feedback")}</h2>
        <button
          class="toast-dismiss"
          type="button"
          title=${t("Close")}
          aria-label=${t("Close")}
          ?disabled=${this.sending}
          @click=${this.close}
        >
          ${icon("close")}
        </button>
      </header>
      ${
        this.issue
          ? html`<section class="feedback-receipt" role="status">
              ${icon("check-circle")}
              <h3>${t("Feedback sent")}</h3>
              <a
                href=${`https://github.com/PeterShanxin/Meowcal-Sub/issues/${this.issue}`}
                target="_blank"
                rel="noopener noreferrer"
                >${t("View issue #{number}", { number: this.issue })} ↗</a
              >
            </section>`
          : html`<form @submit=${this.send}>
              <div class="feedback-scroll">
                <fieldset class="feedback-fields" ?disabled=${this.sending}>
                  ${
                    this.reviewing && preview
                      ? this.renderPublicPreview(preview)
                      : html`
                          <label class="field"
                            ><span>${t("Feedback type")}</span
                            ><select
                              class="select"
                              required
                              .value=${this.type}
                              @change=${(e: Event) => {
                                this.type = (e.target as HTMLSelectElement).value as FeedbackType;
                                this.edited();
                              }}
                            >
                              <option value="" disabled ?selected=${!this.type}>
                                ${t("Choose a type")}
                              </option>
                              ${Object.entries(feedbackTypes).map(([key, label]) => html`<option value=${key} ?selected=${key === this.type}>${t(label)}</option>`)}
                            </select></label
                          >
                          <label class="field">
                            <span>${t("Issue title")}</span>
                            <input
                              class="feedback-title"
                              name="issue-title"
                              required
                              maxlength="120"
                              .value=${this.issueTitle}
                              @input=${(e: Event) => {
                                const input = e.target as HTMLInputElement;
                                input.setCustomValidity("");
                                this.issueTitle = input.value;
                                this.edited();
                              }}
                            />
                          </label>
                          <label class="field">
                            <span>${t("Description")}</span>
                            <textarea
                              rows="2"
                              maxlength="4000"
                              required
                              placeholder=${t("What happened?")}
                              .value=${this.description}
                              @input=${(e: Event) => {
                                const input = e.target as HTMLTextAreaElement;
                                input.setCustomValidity("");
                                this.description = input.value;
                                this.edited();
                              }}
                            ></textarea>
                          </label>
                          ${
                            preview
                              ? html`<section class="feedback-attachments">
                                  <label class="feedback-basic">
                                    <input
                                      type="checkbox"
                                      .checked=${this.basic}
                                      @change=${(e: Event) => {
                                        this.basic = (e.target as HTMLInputElement).checked;
                                        this.edited();
                                      }}
                                    />
                                    <span
                                      >${t("Include public app version and operating system")}</span
                                    >
                                  </label>
                                  ${
                                    preview.materials.length
                                      ? html`<div class="feedback-material-picker">
                                          <label
                                            ><span
                                              >${t("Attach encrypted troubleshooting materials")}</span
                                            ><input
                                              role="switch"
                                              type="checkbox"
                                              class="switch"
                                              .checked=${this.expanded}
                                              @change=${(e: Event) => {
                                                this.expanded = (
                                                  e.target as HTMLInputElement
                                                ).checked;
                                                if (!this.expanded && this.selected.size) {
                                                  this.selected = new Set();
                                                  this.edited();
                                                }
                                              }}
                                          /></label>
                                          ${materialAdvice(preview.materials, this.type, this.logLevel)}
                                          ${this.expanded ? html`${renderDiagnostics(preview, false, this.logLevel)}${renderMaterials(preview.materials, this.type, this.selected, (id, checked) => this.selectMaterial(id, checked))}` : nothing}
                                        </div>`
                                      : materialAdvice(preview.materials, this.type, this.logLevel)
                                  }
                                </section>`
                              : html`<p role="status" class="feedback-muted">
                                  ${this.loading ? t("Preparing local preview…") : t("The local preview is unavailable. Reopen feedback in the Windows app.")}
                                </p>`
                          }
                        `
                  }
                </fieldset>
              </div>
              <footer class="feedback-footer">
                ${this.message ? html`<p class="feedback-error-text" role="alert">${t(this.message)}</p>` : nothing}
                <div class="feedback-footer-row">
                  ${
                    this.reviewing
                      ? html`<button
                          class="secondary-button compact"
                          type="button"
                          ?disabled=${this.sending}
                          @click=${this.backToDraft}
                        >
                          ${t("Back")}
                        </button>`
                      : html`<p>
                          ${icon("shield")}<span
                            >${t("Your title and description will be public on GitHub. Review them before posting.")}</span
                          >
                        </p>`
                  }
                  <button
                    class="primary-button compact feedback-send"
                    type="submit"
                    ?disabled=${!preview || this.sending}
                  >
                    ${this.sending ? icon("spinner", "spin") : nothing}${t(this.reviewing ? "Post issue" : "Review issue")}
                  </button>
                </div>
              </footer>
            </form>`
      }
    </dialog>`;
  }
}
