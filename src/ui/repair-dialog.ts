import { LitElement, html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { t } from "../i18n";
import type { UiSnapshot } from "./contracts";
import { setupProgress } from "./setup-progress";
import { errorMessage } from "./error-copy";

type State =
  | "healthy"
  | "restored"
  | "notInstalled"
  | "needsLanguage"
  | "needsDownload"
  | "failed"
  | "unchecked";
type Report = Record<
  "translation" | "acceleration" | "recognition",
  { state: State; detail?: string }
>;
const labels = {
  translation: "Local translation",
  recognition: "Text recognition",
  acceleration: "Hardware acceleration",
} as const;
const outcomes = {
  healthy: "Ready",
  restored: "Repaired",
  notInstalled: "Optional · not installed",
  needsLanguage: "Recognition language needed",
  needsDownload: "Download needed",
  failed: "Check failed",
  unchecked: "Could not check",
} as const;

@customElement("meowcal-repair")
export class RepairDialog extends LitElement {
  @property({ attribute: false }) snapshot!: UiSnapshot;
  @state() private report: Report | null = null;
  @state() private working = false;
  @state() private progress = "";
  @state() private error = "";
  @state() private downloadAttempted = false;
  protected createRenderRoot() {
    return this;
  }

  async open() {
    this.querySelector("dialog")?.showModal();
    if (!this.working) await this.check(false);
  }

  private async check(allowDownload: boolean) {
    if (this.working) return;
    this.working = true;
    this.error = "";
    this.progress = t("Checking local files…");
    this.report = null;
    this.downloadAttempted = allowDownload;
    let unlisten: (() => void) | undefined;
    try {
      if (window.TauriBridge.isBrowserMode()) {
        this.error = t("Open the desktop app to check this device.");
        return;
      }
      unlisten = await window.TauriBridge.event.listen("repair-progress", ({ payload }) => {
        if (typeof payload === "string") this.progress = setupProgress(payload) ?? this.progress;
      });
      this.report = await window.TauriBridge.invoke<Report>("check_repair", { allowDownload });
      this.dispatchEvent(new Event("repair-complete"));
    } catch (error) {
      const detail = errorMessage(error);
      this.error =
        detail === "TRANSLATION_ACTIVE"
          ? t("Stop translation before checking this device.")
          : detail;
    } finally {
      unlisten?.();
      this.working = false;
    }
  }

  private async installLanguage() {
    if (this.working) return;
    this.working = true;
    this.progress = t("Opening Windows language setup…");
    this.error = "";
    try {
      await window.TauriBridge.invoke("install_ocr_language", {
        languageTag: this.snapshot.settings.sourceLanguage,
      });
    } catch (error) {
      this.error = errorMessage(error);
      return;
    } finally {
      this.working = false;
    }
    await this.check(false);
  }

  protected render() {
    const report = this.report;
    const setup =
      report &&
      !this.snapshot.settings.translation.localEngine.model &&
      report.translation.state === "notInstalled";
    const needsDownload =
      report && Object.values(report).some((row) => row.state === "needsDownload");
    const retryDownload =
      this.downloadAttempted &&
      (this.error ||
        [report?.translation, report?.acceleration].some((row) => row?.state === "failed"));
    const needsAttention =
      report &&
      Object.values(report).some((row) =>
        ["needsLanguage", "needsDownload", "unchecked", "failed"].includes(row.state),
      );
    const summary = retryDownload
      ? "Download failed. Check your connection and try again."
      : needsAttention
        ? "Some components need attention."
        : "Check complete.";
    return html`<dialog class="feedback-dialog" aria-labelledby="repair-title">
      <header class="feedback-header"><h2 id="repair-title">${t("Check & Repair")}</h2></header>
      <div class="feedback-fields" aria-live="polite">
        ${this.working ? html`<p role="status">${this.progress}</p>` : nothing}
        ${
          report
            ? html`<p role="status">${t(summary)}</p>
                <dl class="list">
                  ${(Object.keys(labels) as (keyof Report)[]).map((key) => {
                    const row = report[key];
                    return html`<div class="list-row">
                      <dt>${t(labels[key])}</dt>
                      <dd>
                        ${t(outcomes[row.state])}
                        ${
                          row.detail
                            ? html`<details>
                                <summary>${t("Technical details")}</summary>
                                ${row.detail}
                              </details>`
                            : nothing
                        }
                      </dd>
                    </div>`;
                  })}
                </dl>`
            : nothing
        }
        ${this.error ? html`<p role="alert">${this.error}</p>` : nothing}
      </div>
      <footer class="feedback-footer">
        <div class="feedback-footer-row">
          ${
            setup
              ? html`<button
                  type="button"
                  class="secondary-button"
                  ?disabled=${this.working}
                  @click=${() => {
                    this.querySelector("dialog")?.close();
                    this.dispatchEvent(new Event("setup-needed"));
                  }}
                >
                  ${t("Set up translation")}
                </button>`
              : nothing
          }
          ${needsDownload || retryDownload ? html`<button type="button" class="primary-button compact" ?disabled=${this.working} @click=${() => this.check(true)}>${t(retryDownload ? "Retry download" : "Download needed files")}</button>` : nothing}
          ${report?.recognition.state === "needsLanguage" ? html`<button type="button" class="secondary-button" ?disabled=${this.working} @click=${this.installLanguage}>${t("Install recognition language")}</button>` : nothing}
          ${!retryDownload && (this.error || (report && Object.values(report).some((row) => row.state === "failed"))) ? html`<button type="button" class="secondary-button" ?disabled=${this.working} @click=${() => this.check(false)}>${t("Try again")}</button>` : nothing}
          <button
            type="button"
            class="secondary-button"
            @click=${() => this.querySelector("dialog")?.close()}
          >
            ${t("Close")}
          </button>
        </div>
      </footer>
    </dialog>`;
  }
}
