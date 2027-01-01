import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { live } from "lit/directives/live.js";
import { t } from "../i18n";
import { LocaleController } from "../i18n/lit-controller";
import { icon } from "./icons";
import { showModalFrom } from "./motion";
import { invitation, peekingCat } from "./usage-invite";
import { shownFamily } from "./theme";
import "../styles/usage-details-themes.css";
import "../styles/usage.css";

export interface UsageStatus {
  available: boolean;
  enabled: boolean;
  /** The window that reads the status still has the question for this profile. */
  ask: boolean;
  /** Sharing covers the current scope, not only that of an earlier version. */
  installation_consent: boolean;
}

/** An earlier user is told about one thing at a time. */
let deferThemeNoticeThisRun = false;

/** Consent lives outside the settings autosave queue. Opening details never opts in. */
@customElement("meowcal-usage")
export class UsageStatistics extends LitElement {
  @property() surface: "home" | "settings" | "details" = "settings";
  @state() private status?: UsageStatus;
  @state() private failed = false;
  @state() private saving = false;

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
        : await window.TauriBridge.invoke<UsageStatus>("usage_status", {
            prompt: this.surface === "home",
          });
      if (this.surface === "home") {
        deferThemeNoticeThisRun ||= this.invites(this.status);
        this.toggleAttribute("data-defer-theme-notice", deferThemeNoticeThisRun);
        this.setAttribute("data-usage-loaded", "");
      }
    } catch {
      this.failed = true;
      if (this.surface === "home") this.setAttribute("data-usage-loaded", "");
    }
  }

  private invites({ available, enabled, ask }: UsageStatus): boolean {
    return available && !enabled && (ask || invitation.open);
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
      };
      invitation.open = false;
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
    const { available, enabled, installation_consent } = this.status;
    if (this.surface === "details")
      return html`<button type="button" class="link-button" @click=${this.showDetails}>
          ${t("Details")}</button
        >${this.dialog()}`;
    if (this.surface === "home")
      return this.invites(this.status)
        ? html`<meowcal-usage-invite></meowcal-usage-invite>`
        : nothing;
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
