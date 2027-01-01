import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { live } from "lit/directives/live.js";
import { t } from "../i18n";
import { LocaleController } from "../i18n/lit-controller";
import { icon } from "./icons";
import { showModalFrom } from "./motion";
import { observeReadableNotice } from "./usage-notice-visibility";
import { peekingCat } from "./usage-invite";
import { shownFamily } from "./theme";
import "../styles/usage-details-themes.css";
import "../styles/usage.css";

interface Status {
  available: boolean;
  enabled: boolean;
  ask: boolean;
  reinvite?: boolean;
  installation_consent: boolean;
}

function fields(deviceCounts: boolean) {
  return [
    [
      "schema, summary",
      t(
        "Format version and a random code for this summary. A retry reuses the code so each session counts once.",
      ),
    ],
    ...(deviceCounts
      ? [
          [
            "contribution",
            t(
              "Original UTC reporting day and local first-report and error flags for the day and month. No device identifier.",
            ),
          ],
        ]
      : []),
    ["sessions", t("Each row counts sessions with the same settings and results.")],
    ["version, arch", t("App version and processor type (x64 or ARM64).")],
    ["source, target", t("Subtitle language and translation language.")],
    [
      "profile, routing",
      t("Recognition mode and whether you chose it, it was the default, or the choice is unknown."),
    ],
    ["reader, fallback", t("Reader used and the first reason for switching readers, if any.")],
    ["backend", t("Which processor translated the subtitles (CPU, GPU, NPU or unknown).")],
    [
      "errorCounts",
      t(
        "Each session counts once per issue. We count only failed captures, display changes, recognition failures, translation failures, translation timeouts and failed overlay updates.",
      ),
    ],
    [
      "latency",
      t(
        "Counts by typical time to display a translation, in seconds. In order, under 0.5, 0.5–1, 1–2, 2–4, 4–8, 8 or more, and no timing.",
      ),
    ],
  ];
}

/** Consent lives outside the settings autosave queue. Merely opening the
 * preview never opts in, and only native code can construct a request. */
let deferThemeNoticeThisRun = false;

@customElement("meowcal-usage")
export class UsageStatistics extends LitElement {
  @property() surface: "home" | "setup" | "settings" | "details" = "settings";
  @property({ attribute: false }) onSettings?: () => void;
  @state() private status?: Status;
  @state() private failed = false;
  @state() private saving = false;
  @state() private preview?: string | null;
  @state() private previewFailed = false;
  private generation = 0;
  private stopNotice?: () => void;

  constructor() {
    super();
    new LocaleController(this);
  }

  protected createRenderRoot() {
    return this;
  }

  protected firstUpdated() {
    void this.load();
  }

  private async load() {
    this.failed = false;
    try {
      this.status = window.TauriBridge.isBrowserMode()
        ? { available: false, enabled: false, ask: false, installation_consent: false }
        : await window.TauriBridge.invoke<Status>("usage_status", {
            prompt: this.surface === "home" || this.surface === "setup",
          });
      if (this.surface === "home") {
        deferThemeNoticeThisRun ||=
          this.status.available && (this.status.ask || !!this.status.reinvite);
        this.toggleAttribute("data-defer-theme-notice", deferThemeNoticeThisRun);
        this.setAttribute("data-usage-loaded", "");
      }
      if (
        (this.surface === "home" || this.surface === "setup") &&
        this.status.available &&
        this.status.ask
      ) {
        await this.updateComplete;
        if (!this.isConnected) return;
        this.stopNotice?.();
        this.stopNotice = observeReadableNotice(this, () => void this.noticeShown());
      }
    } catch {
      this.failed = true;
      if (this.surface === "home") this.setAttribute("data-usage-loaded", "");
    }
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    this.stopNotice?.();
    this.stopNotice = undefined;
  }

  private async noticeShown() {
    if (
      !this.status?.ask ||
      (this.surface !== "home" && this.surface !== "setup") ||
      !this.isConnected
    )
      return;
    try {
      const enabled = await window.TauriBridge.invoke<boolean>("usage_notice_shown");
      this.status = {
        ...this.status,
        enabled,
        installation_consent: enabled,
        ask: enabled && this.status.ask,
      };
    } catch {
      this.failed = true;
    }
  }

  private async choose(enabled: boolean) {
    if (this.saving || !this.status) return;
    this.saving = true;
    this.failed = false;
    try {
      await window.TauriBridge.invoke("usage_choose", { enabled });
      this.status = {
        ...this.status,
        enabled,
        installation_consent: enabled,
        ask: this.surface === "setup",
      };
    } catch {
      this.failed = true;
    } finally {
      this.saving = false;
    }
  }

  private async showPreview(event: Event) {
    const generation = ++this.generation;
    this.preview = undefined;
    this.previewFailed = false;
    const dialog = this.querySelector("dialog")!;
    const raw = dialog.querySelector<HTMLDetailsElement>(".usage-raw");
    if (raw) raw.open = false;
    const content = dialog.querySelector(".usage-details");
    if (content) content.scrollTop = 0;
    showModalFrom(dialog, event.currentTarget as HTMLElement);
    try {
      const body = window.TauriBridge.isBrowserMode()
        ? null
        : await window.TauriBridge.invoke<string | null>("usage_preview");
      if (generation === this.generation) this.preview = body;
    } catch {
      if (generation === this.generation) this.previewFailed = true;
    }
  }

  private dialog() {
    const deviceCounts = this.status?.installation_consent || !this.status?.enabled;
    return html`<dialog class="usage-dialog" aria-labelledby="usage-heading">
      <header>
        <h2 id="usage-heading">${t("Help improve Meowcal Sub’s features and performance")}</h2>
        ${shownFamily(null) === "sketch" ? peekingCat : nothing}
        <form method="dialog"><button class="quiet-button">${t("Close")}</button></form>
      </header>
      <div class="usage-details">
        <div class="usage-privacy-note">
          ${icon("shield")}
          <div>
            <strong>${t("Only the data below is sent")}</strong>
            <p>
              ${t("No subtitles, translations, screenshots, account details or device identifiers.")}
            </p>
          </div>
        </div>
        <section class="usage-category" aria-labelledby="usage-category-heading">
          <h3 id="usage-category-heading">${t("What we send")}</h3>
          <dl class="usage-category-list">
            <dt>${t("App usage")}</dt>
            <dd>
              ${t("Language pairs, app version, processor type and recognition and translation methods.")}
            </dd>
            <dt>${t("Performance and errors")}</dt>
            <dd>${deviceCounts
                ? t("Translation time ranges, counts of six error types, and whether each type is first reported on the UTC day or month.")
                : t("Translation time ranges and counts of six types of errors.")}</dd>
            ${
              deviceCounts
                ? html`<dt>${t("Estimated active installations")}</dt>
                    <dd>
                      ${t("We send the original report date and whether it is the first report of the UTC day or month. No device identifier. Counts are estimates; missed reports, reinstalling or re-enabling can change them.")}
                    </dd>`
                : nothing
            }
          </dl>
        </section>
        <section class="usage-retention" aria-labelledby="usage-retention-heading">
          <h3 id="usage-retention-heading">${t("Sending and storage")}</h3>
          <p>
            ${t("Summaries only include sessions started while sharing is enabled. We send a summary at most once a day.")}
          </p>
          <p>
            ${t("Turn this off anytime in Settings → Privacy.")}
            ${
              deviceCounts
                ? t(
                    "Turning sharing off cancels unsent data. Local session records stay available for feedback for 7 days. The service keeps aggregate totals long term.",
                  )
                : t(
                    "Turning sharing off cancels pending sends. Local records stay available for feedback for 7 days. The service keeps daily totals for 13 months.",
                  )
            }
          </p>
        </section>
        <details class="usage-raw disclosure">
          <summary>${icon("chevron-right")}${t("View raw summary and fields")}</summary>
          <div class="usage-raw-content">
            <strong
              >${this.status?.enabled && this.status.available ? t("Your next summary") : t("Local preview only")}</strong
            >
            ${
              this.preview
                ? html`<pre dir="ltr" tabindex="0">${this.preview}</pre>`
                : html`<p role="status">
                    ${this.previewFailed ? t("Couldn’t prepare a preview.") : this.preview === undefined ? t("Preparing preview…") : t("No new sessions to share.")}
                  </p>`
            }
            <dl class="usage-field-list">
              ${fields(deviceCounts).map(
                ([name, detail]) =>
                  html`<dt><code>${name}</code></dt>
                    <dd>${detail}</dd>`,
              )}
            </dl>
          </div>
        </details>
      </div>
    </dialog>`;
  }

  protected render() {
    if (!this.status) {
      return this.failed && this.surface === "settings"
        ? html`<p role="alert">
            ${t("Couldn’t load your privacy settings.")}
            <button class="link-button" type="button" @click=${this.load}>${t("Try again")}</button>
          </p>`
        : nothing;
    }
    const { available, enabled, ask, reinvite, installation_consent } = this.status;
    if (this.surface === "details")
      return html`<button type="button" class="link-button" @click=${this.showPreview}>
          ${t("Details")}</button
        >${this.dialog()}`;
    if (this.surface === "home" && available && reinvite && !enabled)
      return html`<meowcal-usage-invite></meowcal-usage-invite>`;
    if ((!ask || !available) && this.surface !== "settings") return nothing;
    if (this.failed && this.surface !== "settings") return nothing;
    if (this.surface !== "settings") {
      const ready = enabled && installation_consent;
      return html`<div class=${this.surface === "home" ? "usage-notice" : "usage-setup-notice"} role="status">
        <div class="usage-notice-copy">
          <strong>${t("Help improve Meowcal Sub’s features and performance")}</strong>
          <p>
            ${t("Meowcal Sub sends performance, error and language usage data to make it faster and fix issues. No subtitles, translations or screenshots. You can turn this off anytime.")}
          </p>
        </div>
        <div class="usage-notice-actions">
          <button
            class="link-button usage-dismiss"
            type="button"
            ?disabled=${!ready}
            @click=${() => {
              this.status = { ...this.status!, ask: false };
            }}
          >
            ${t("Got it")}
          </button>
          <button
            class="link-button"
            type="button"
            ?disabled=${!ready || !this.onSettings}
            @click=${() => this.onSettings?.()}
          >
            ${t("Go to Settings")}
          </button>
        </div>
      </div>`;
    }
    return html`<div class="usage-panel">
      <div class="usage-heading">
        <label for="usage-switch"><strong>${t("Help improve Meowcal Sub’s features and performance")}</strong></label>
        <input
          id="usage-switch"
          aria-describedby=${available ? "usage-disclosure usage-exclusions" : "usage-disclosure"}
          type="checkbox"
          role="switch"
          class="switch"
          .checked=${live(enabled)}
          ?disabled=${this.saving || !available}
          @change=${(event: Event) => this.choose((event.target as HTMLInputElement).checked)}
        />
      </div>
      <div class="usage-disclosure">
        <p id="usage-disclosure">
          ${
            available
              ? enabled && !installation_consent
                ? t("Share language and timing stats.")
                : t("Share language, performance and error stats, and activity estimates.")
              : t("Sharing is unavailable in this build. No usage statistics are sent.")
          }
        </p>
        <div class="usage-disclosure-footer">
          ${
            available
              ? html`<p id="usage-exclusions">${t("No text, images, account or device IDs.")}</p>`
              : nothing
          }
          <button type="button" class="link-button" @click=${this.showPreview}>
            ${t("Usage details")}${icon("chevron-right")}
          </button>
        </div>
      </div>
      ${this.failed ? html`<p role="alert">${t("Couldn’t save your choice. Try again.")}</p>` : nothing}
      ${this.dialog()}
    </div>`;
  }
}
