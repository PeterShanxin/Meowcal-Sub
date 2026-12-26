import { LitElement, html, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { getLocale, t } from "../i18n";
import { requestAutomaticProfile, type AutomaticStatus } from "./automatic-profile";
import type { UiSnapshot } from "./contracts";
import {
  initialRepairProgress,
  renderRepairProgress,
  updateRepairProgress,
  type RepairProgress,
} from "./repair-progress";
import { languageLabel } from "./languages";
import { errorMessage } from "./error-copy";
import { repairStep, type RepairFailure, type RepairStep } from "./repair-next-step";

type State =
  | "healthy"
  | "restored"
  | "notInstalled"
  | "needsLanguage"
  | "needsDownload"
  | "failed"
  | "fallback"
  | "unchecked";
type Report = Record<
  "translation" | "acceleration" | "recognition",
  { state: State; detail?: string }
> & { recognitionPacks?: { id: string; tags?: string[]; detail?: string; state: State }[] };
const labels = {
  translation: "Local translation",
  recognition: "Text recognition",
  acceleration: "Hardware acceleration",
} as const;
const outcomes = {
  fallback: "Using a fallback reader",
  healthy: "Ready",
  restored: "Repaired",
  notInstalled: "Optional · not installed",
  needsLanguage: "Recognition language needed",
  needsDownload: "Download needed",
  failed: "Check failed",
  unchecked: "Could not check",
} as const;

/** The installer keeps the settings and the model that are already on this PC. */
const downloadPage = () =>
  `https://meowcal.shanxin.dev/${getLocale() === "zh-CN" ? "zh-CN/" : ""}#download`;

@customElement("meowcal-repair")
export class RepairDialog extends LitElement {
  @property({ attribute: false }) snapshot!: UiSnapshot;
  @state() private report: Report | null = null;
  @property({ attribute: false }) installRecognitionLanguage!: () => Promise<void>;
  @property({ attribute: false }) refreshAutomatic!: () => Promise<AutomaticStatus | null>;
  @state() private working = false;
  @state() private installingAcceleration = false;
  @state() private accelerationEligible = false;
  @state() private progress: RepairProgress | null = null;
  @state() private elapsed = 0;
  @state() private error = "";
  /** What stopped the check itself, when only a next step can explain it. */
  @state() private stopped = "";
  @state() private downloadAttempted = false;
  protected createRenderRoot() {
    return this;
  }

  async open() {
    this.querySelector("dialog")?.showModal();
    if (!this.working) await this.check(false);
  }

  private async check(allowDownload: boolean, installAcceleration = false) {
    if (this.working) return;
    this.working = true;
    this.error = this.stopped = "";
    this.installingAcceleration = installAcceleration;
    this.progress = initialRepairProgress();
    if (installAcceleration) this.progress.label = t("Downloading acceleration…");
    const started = performance.now();
    this.elapsed = 0;
    const ticker = window.setInterval(() => {
      this.elapsed = Math.floor((performance.now() - started) / 1000);
    }, 1000);
    if (!installAcceleration) this.report = null;
    this.downloadAttempted = allowDownload;
    const listeners: Array<() => void> = [];
    try {
      if (window.TauriBridge.isBrowserMode()) {
        this.error = t("Open the desktop app to check this device.");
        return;
      }
      const progressEvent = async (name: string) => {
        listeners.push(
          await window.TauriBridge.event.listen(name, ({ payload }) => {
            if (typeof payload === "string" && this.progress)
              this.progress = updateRepairProgress(this.progress, payload);
          }),
        );
      };
      if (installAcceleration) {
        await progressEvent("automatic-progress");
        const profile = await requestAutomaticProfile("download");
        if (!profile || profile.canDownload)
          throw new Error(
            t("Acceleration installation did not finish. Check your connection and try again."),
          );
        this.installingAcceleration = false;
        this.accelerationEligible = false;
        this.report = null;
        this.progress = initialRepairProgress();
      }
      await progressEvent("repair-progress");
      const report = await window.TauriBridge.invoke<Report>("check_repair", { allowDownload });
      const profile =
        report.acceleration.state === "notInstalled" || installAcceleration
          ? await this.refreshAutomatic()
          : null;
      this.accelerationEligible =
        report.acceleration.state === "notInstalled" && profile?.canDownload === true;
      this.report = report;
      const damaged = new Set(
        report.recognitionPacks
          ?.filter((pack) => ["needsDownload", "failed"].includes(pack.state))
          .map((pack) => pack.id),
      );
      const success =
        !damaged.size &&
        [report.translation, report.recognition].every((row) =>
          ["healthy", "restored"].includes(row.state),
        );
      this.dispatchEvent(new CustomEvent("repair-complete", { detail: { damaged, success } }));
    } catch (error) {
      const detail = errorMessage(error);
      if (detail === "TRANSLATION_ACTIVE")
        this.error = t("Stop translation before checking this device.");
      else if (this.installingAcceleration)
        this.error = t(
          "Acceleration installation did not finish. Check your connection and try again.",
        );
      else this.stopped = detail;
    } finally {
      window.clearInterval(ticker);
      for (const unlisten of listeners) unlisten();
      this.installingAcceleration = false;
      this.working = false;
    }
  }

  private async installLanguage() {
    if (this.working) return;
    this.working = true;
    this.progress = null;
    this.error = this.stopped = "";
    try {
      await this.installRecognitionLanguage();
    } catch (error) {
      this.error = errorMessage(error);
      return;
    } finally {
      this.working = false;
    }
    await this.check(false);
  }

  /** The next step after a failure that this check could not repair. */
  private nextStep(needsDownload: boolean): RepairStep | null {
    const context = { downloading: this.downloadAttempted, needsDownload };
    if (this.stopped) return repairStep([{ detail: this.stopped }], context);
    const { translation, recognition, acceleration, recognitionPacks = [] } = this.report ?? {};
    const failures = [
      translation,
      recognition,
      ...recognitionPacks,
      acceleration && { ...acceleration, optional: true },
    ].filter((row) => row?.state === "failed");
    return failures.length ? repairStep(failures as RepairFailure[], context) : null;
  }

  private async openLink(link: "download" | "windowsSettings") {
    try {
      if (link === "windowsSettings") await window.TauriBridge.invoke("open_store_repair");
      else await window.TauriBridge.invoke("plugin:opener|open_url", { url: downloadPage() });
    } catch {
      this.error = t("Could not open the link.");
    }
  }

  private reportProblem(code: string) {
    this.querySelector("dialog")?.close();
    this.dispatchEvent(new CustomEvent("report-problem", { detail: code }));
  }

  protected render() {
    const report = this.report;
    const setup =
      report &&
      !this.snapshot.settings.translation.localEngine.model &&
      report.translation.state === "notInstalled";
    const packs = report?.recognitionPacks ?? [];
    const findings = report
      ? [report.translation, report.recognition, report.acceleration, ...packs]
      : [];
    const needsDownload = findings.some((row) => row.state === "needsDownload");
    const step = this.working ? null : this.nextStep(needsDownload);
    const retryDownload =
      this.downloadAttempted && (step?.retry === "download" || Boolean(this.error));
    const needsAttention =
      report &&
      findings.some((row) =>
        ["needsLanguage", "needsDownload", "unchecked", "failed", "fallback"].includes(row.state),
      );
    const summary =
      step?.text ?? t(needsAttention ? "Some components need attention." : "Check complete.");
    return html`<dialog class="feedback-dialog" aria-labelledby="repair-title">
      <header class="feedback-header"><h2 id="repair-title">${t("Check & Repair")}</h2></header>
      <div class="feedback-fields">
        ${this.working ? (this.progress ? renderRepairProgress(this.progress, this.elapsed, !this.installingAcceleration) : html`<p role="status">${t("Opening Windows language setup…")}</p>`) : nothing}
        ${
          report && !this.working
            ? html`${this.error ? nothing : html`<p role="status">${summary}</p>`}
                <dl class="list repair-results">
                  ${(Object.keys(labels) as (keyof typeof labels)[]).map((key) => {
                    const row = report[key];
                    return html`<div class="list-row">
                      <dt>${t(labels[key])}</dt>
                      <dd>
                        <div class="repair-outcome">
                          <span>${t(outcomes[row.state])}</span>
                          ${
                            key === "acceleration" &&
                            this.accelerationEligible &&
                            this.snapshot.automatic?.canDownload
                              ? html`<button
                                  type="button"
                                  class="secondary-button"
                                  @click=${() => this.check(false, true)}
                                >
                                  ${t("Install acceleration ({size} MiB)", { size: Math.ceil(this.snapshot.automatic.downloadBytes / 1048576) })}
                                </button>`
                              : nothing
                          }
                        </div>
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
                  ${packs.map(
                    (pack) =>
                      html`<div class="list-row">
                        <dt>${pack.tags?.map(languageLabel).join(", ") || pack.id}</dt>
                        <dd>
                          ${t(outcomes[pack.state])}
                          ${
                            pack.detail
                              ? html`<details>
                                  <summary>${t("Technical details")}</summary>
                                  ${pack.detail}
                                </details>`
                              : nothing
                          }
                        </dd>
                      </div>`,
                  )}
                </dl>`
            : nothing
        }
        ${this.error ? html`<p role="alert">${this.error}</p>` : nothing}
        ${
          this.stopped && step
            ? html`<p role="alert">${step.text}</p>
                <details>
                  <summary>${t("Technical details")}</summary>
                  ${this.stopped}
                </details>`
            : nothing
        }
      </div>
      <footer class="feedback-footer">
        <div class="feedback-footer-row">
          ${
            step
              ? html`<button
                  type="button"
                  class="secondary-button repair-report"
                  @click=${() => this.reportProblem(step.code)}
                >
                  ${t("Report this problem")}
                </button>`
              : nothing
          }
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
          ${
            step?.open
              ? html`<button
                  type="button"
                  class="primary-button compact"
                  @click=${() => this.openLink(step.open!)}
                >
                  ${t(step.open === "download" ? "Download Meowcal Sub" : "Open Windows Settings")}
                </button>`
              : nothing
          }
          ${needsDownload || retryDownload ? html`<button type="button" class="primary-button compact" ?disabled=${this.working} @click=${() => this.check(true)}>${t(retryDownload ? "Retry download" : "Download needed files")}</button>` : nothing}
          ${report?.recognition.state === "needsLanguage" ? html`<button type="button" class="secondary-button" ?disabled=${this.working} @click=${this.installLanguage}>${t("Install recognition language")}</button>` : nothing}
          ${!retryDownload && ((!report && this.error) || (step && step.retry !== "never")) ? html`<button type="button" class="secondary-button" ?disabled=${this.working} @click=${() => this.check(false)}>${t("Try again")}</button>` : nothing}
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
