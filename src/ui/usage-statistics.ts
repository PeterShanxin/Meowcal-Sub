import { html, LitElement, nothing } from "lit";
import { customElement, property, state } from "lit/decorators.js";
import { live } from "lit/directives/live.js";
import { t } from "../i18n";
import { LocaleController } from "../i18n/lit-controller";
import { icon } from "./icons";
import { showModalFrom } from "./motion";
import { promptTurn } from "./prompt-turn";
import { keptRows, sentRows, type DetailRow, type UsageScope } from "./usage-detail-rows";
import { invitation, peekingCat } from "./usage-invite";
import { shownFamily } from "./theme";
import "./usage-update";
import "../styles/usage-details-themes.css";
import "../styles/usage.css";

export interface UsageStatus {
  available: boolean;
  enabled: boolean;
  /** The window that reads the status still has the question for this profile. */
  ask: boolean;
  /** Sharing covers the activity estimates of 0.20.1. */
  installation_consent: boolean;
  /** Sharing also covers missed lines and the theme. */
  lines_consent: boolean;
}

/** While sharing is off, what turning it on would cover. */
const scopeOf = ({ enabled, installation_consent, lines_consent }: UsageStatus): UsageScope =>
  !enabled || lines_consent ? "lines" : installation_consent ? "counts" : "sessions";

const list = (rows: DetailRow[]) =>
  html`<dl class="usage-category-list">
    ${rows.map(
      ([name, text]) =>
        html`<dt>${name}</dt>
          <dd>${text}</dd>`,
    )}
  </dl>`;

/** Consent lives outside the settings autosave queue. Opening details never opts in. */
@customElement("meowcal-usage")
export class UsageStatistics extends LitElement {
  @property() surface: "home" | "settings" | "details" = "settings";
  /** Home has another prompt for this user. The news about the statistics can wait for it. */
  @property({ attribute: false }) othersDue = false;
  /** Details of everything this version can send, also where sharing covers less. */
  @property({ type: Boolean }) whole = false;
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
        ? {
            available: false,
            enabled: false,
            ask: false,
            installation_consent: false,
            lines_consent: false,
          }
        : await window.TauriBridge.invoke<UsageStatus>("usage_status", {
            prompt: this.surface === "home",
          });
    } catch {
      this.failed = true;
    }
    if (this.surface === "home") {
      promptTurn.settle(this.invites(this.status));
      this.dispatchEvent(new Event("prompts-settled", { bubbles: true }));
    }
  }

  private invites(status?: UsageStatus): boolean {
    return !!status?.available && !status.enabled && (status.ask || invitation.open);
  }

  /** Sharing goes on under earlier terms: this version can send more, once agreed. */
  private updates({ available, enabled, lines_consent }: UsageStatus): boolean {
    const turn = promptTurn.holds("update") || (!this.othersDue && promptTurn.free("update"));
    return available && enabled && !lines_consent && turn;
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
        lines_consent: enabled,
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
    const scope = this.whole ? "lines" : scopeOf(this.status!);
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
              ${scope === "lines" ? t("We’ll announce later changes on Home first.") : nothing}
            </p>
          </div>
        </div>
        <section class="usage-category" aria-labelledby="usage-category-heading">
          <h3 id="usage-category-heading">${t("What we send")}</h3>
          ${list(sentRows(scope))}
        </section>
        <section class="usage-retention" aria-labelledby="usage-retention-heading">
          <h3 id="usage-retention-heading">${t("Sending and storage")}</h3>
          ${list(keptRows(scope))}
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
    const { available, enabled } = this.status;
    if (this.surface === "details")
      return html`<button type="button" class="link-button" @click=${this.showDetails}>
          ${this.whole ? t("View all statistics") : t("Details")}</button
        >${this.dialog()}`;
    if (this.surface === "home")
      return this.invites(this.status) && promptTurn.free("usage")
        ? html`<meowcal-usage-invite></meowcal-usage-invite>`
        : this.updates(this.status)
          ? html`<meowcal-usage-update></meowcal-usage-update>`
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
              ? {
                  sessions: t("Share language and timing stats."),
                  counts: t("Share language, performance and error stats, and activity estimates."),
                  lines: t(
                    "Share language, theme, performance and error stats, and activity estimates.",
                  ),
                }[scopeOf(this.status)]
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
