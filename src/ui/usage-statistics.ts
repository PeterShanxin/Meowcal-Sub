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

/** Consent lives outside the settings autosave queue. Opening details never opts in. */
let deferThemeNoticeThisRun = false;

@customElement("meowcal-usage")
export class UsageStatistics extends LitElement {
  @property() surface: "home" | "setup" | "settings" | "details" = "settings";
  @property({ attribute: false }) onSettings?: () => void;
  @state() private status?: Status;
  @state() private failed = false;
  @state() private saving = false;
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

  private showDetails(event: Event) {
    const dialog = this.querySelector("dialog")!;
    const content = dialog.querySelector(".usage-details");
    if (content) content.scrollTop = 0;
    showModalFrom(dialog, event.currentTarget as HTMLElement);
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
              ${t(
                "No subtitles, translations, screenshots, account details or device identifiers.",
              )}
            </p>
          </div>
        </div>
        <section class="usage-category" aria-labelledby="usage-category-heading">
          <h3 id="usage-category-heading">${t("What we send")}</h3>
          <dl class="usage-category-list">
            <dt>${t("App usage")}</dt>
            <dd>
              ${t(
                "Session counts, language pairs, app version and processor type (x64 or ARM64). Recognition mode (chosen, default or unknown), reader used and why it switched. Translation processor (CPU, GPU, NPU or unknown).",
              )}
            </dd>
            <dt>${t("Performance and errors")}</dt>
            <dd>
              ${
                deviceCounts
                  ? t(
                      "Translation time ranges and sessions with capture, display, recognition, translation, timeout or overlay errors. Whether each error type is first reported that UTC day or month.",
                    )
                  : t(
                      "Translation time ranges and sessions with capture, display, recognition, translation, timeout or overlay errors.",
                    )
              }
            </dd>
            ${
              deviceCounts
                ? html`<dt>${t("Active installations")}</dt>
                    <dd>
                      ${t(
                        "We send the original report date and whether it is the first report of the UTC day or month. No device identifier. Counts are estimates; missed reports, reinstalling or re-enabling can change them.",
                      )}
                    </dd>`
                : nothing
            }
          </dl>
        </section>
        <section class="usage-retention" aria-labelledby="usage-retention-heading">
          <h3 id="usage-retention-heading">${t("Sending and storage")}</h3>
          <dl class="usage-category-list">
            <dt>${t("How often")}</dt>
            <dd>
              ${t(
                "At most once every 24 hours, for sessions started while sharing is on. Each summary has a format version and a random number, reused only to avoid double-counting retries.",
              )}
            </dd>
            <dt>${t("Turning it off")}</dt>
            <dd>${t("Anytime in Settings → Privacy. Unsent statistics are cancelled.")}</dd>
            <dt>${t("Kept on this PC")}</dt>
            <dd>
              ${t(
                "Session records stay for 7 days for feedback. With logging off, session records stay in memory only.",
              )}
            </dd>
            <dt>${t("Kept on our server")}</dt>
            <dd>
              ${
                deviceCounts
                  ? t("Aggregate totals long term; summary numbers for 8 days.")
                  : t("Daily totals for 13 months; summary numbers for 8 days.")
              }
            </dd>
          </dl>
        </section>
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
      return html`<button type="button" class="link-button" @click=${this.showDetails}>
          ${t("Details")}</button
        >${this.dialog()}`;
    if (this.surface === "home" && available && reinvite && !enabled)
      return html`<meowcal-usage-invite></meowcal-usage-invite>`;
    if ((!ask || !available) && this.surface !== "settings") return nothing;
    if (this.failed && this.surface !== "settings") return nothing;
    if (this.surface !== "settings") {
      const ready = enabled && installation_consent;
      return html`<div
        class=${this.surface === "home" ? "usage-notice" : "usage-setup-notice"}
        role="status"
      >
        <div class="usage-notice-copy">
          <strong>${t("Help improve Meowcal Sub’s features and performance")}</strong>
          <p>
            ${t(
              "Meowcal Sub sends performance, error and language usage data to make it faster and fix issues. No subtitles, translations or screenshots. You can turn this off anytime.",
            )}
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
        <label for="usage-switch"
          ><strong>${t("Help improve Meowcal Sub’s features and performance")}</strong></label
        >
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
          <button type="button" class="link-button" @click=${this.showDetails}>
            ${t("Usage details")}${icon("chevron-right")}
          </button>
        </div>
      </div>
      ${
        this.failed
          ? html`<p role="alert">${t("Couldn’t save your choice. Try again.")}</p>`
          : nothing
      }
      ${this.dialog()}
    </div>`;
  }
}
