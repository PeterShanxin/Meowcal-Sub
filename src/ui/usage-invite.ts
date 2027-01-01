import { html, LitElement, nothing } from "lit";
import { customElement, state } from "lit/decorators.js";
import { t } from "../i18n";
import { LocaleController } from "../i18n/lit-controller";
import "./home-art";
import { icon } from "./icons";
import { shownFamily } from "./theme";
import { observeReadableNotice } from "./usage-notice-visibility";
import "../styles/usage-invite.css";

const THANKS_MS = 4500;
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** The Sketch cat holds on to an edge of the invitation or details. */
export const peekingCat = html`<span class="invite-cat" aria-hidden="true"
  ><meowcal-art name="peek"></meowcal-art
></span>`;

/** One optional invitation for a previously recorded-off profile. */
@customElement("meowcal-usage-invite")
export class UsageInvite extends LitElement {
  @state() private stage: "ask" | "thanks" | "leaving" | "gone" = "ask";
  @state() private ready = false;
  @state() private saving = false;
  @state() private failed = false;
  private stopNotice?: () => void;
  private timer?: number;

  constructor() {
    super();
    new LocaleController(this);
  }

  protected createRenderRoot() {
    return this;
  }

  protected firstUpdated() {
    this.stopNotice = observeReadableNotice(
      this,
      () => void this.claim(),
      ".invite-line[data-on] > strong, .invite-line[data-on] > .invite-detail, .invite-card > button",
    );
  }

  override disconnectedCallback() {
    super.disconnectedCallback();
    this.stopNotice?.();
    window.clearTimeout(this.timer);
  }

  private async claim() {
    if (!this.isConnected || this.stage !== "ask") return;
    try {
      this.ready = await window.TauriBridge.invoke<boolean>("usage_reinvite_shown");
      if (!this.ready && this.stage === "ask") this.leave();
    } catch {
      this.failed = true;
    }
  }

  private readonly agree = async () => {
    if (!this.ready || this.saving || this.stage !== "ask") return;
    this.saving = true;
    this.failed = false;
    try {
      await window.TauriBridge.invoke("usage_choose", { enabled: true });
      this.stage = "thanks";
      this.timer = window.setTimeout(() => this.leave(), THANKS_MS);
    } catch {
      this.failed = true;
    } finally {
      this.saving = false;
    }
  };

  private readonly decline = async () => {
    if (this.saving || this.stage !== "ask") return;
    this.saving = true;
    this.failed = false;
    try {
      // Explicitly keep sharing off even if the visual receipt has not finished.
      await window.TauriBridge.invoke("usage_choose", { enabled: false });
      this.stopNotice?.();
      this.leave();
    } catch {
      this.failed = true;
    } finally {
      this.saving = false;
    }
  };

  private leave() {
    this.stage = reduced() ? "gone" : "leaving";
    if (this.stage === "leaving") this.timer = window.setTimeout(() => (this.stage = "gone"), 320);
  }

  protected render() {
    if (this.stage === "gone") return nothing;
    const ask = this.stage === "ask";
    const family = shownFamily(null);
    const minimal = family === "minimal";
    return html`<div class="invite-corner" data-stage=${this.stage} data-family-style=${family}>
      ${family === "sketch" ? peekingCat : nothing}
      <div class="invite-card">
        <span class="invite-copy">
          <span class="invite-line" ?data-on=${ask}>
            <strong
              >${
                family === "sketch"
                  ? t("Help improve features and performance")
                  : t("Help improve Meowcal Sub’s features and performance")
              }</strong
            >
            <span class="invite-detail"
              >${t(
                "Sends performance, error and language data.\nNo subtitles, translations or images.",
              )}<meowcal-usage surface="details" ?inert=${!ask}></meowcal-usage
            ></span>
            ${
              this.failed
                ? html`<span role="alert">${t("Couldn’t save your choice. Try again.")}</span>`
                : nothing
            }
          </span>
          <span class="invite-line" ?data-on=${!ask} role="status"
            >${
              ask
                ? nothing
                : minimal
                  ? html`<strong>${t("It’s on. Turn it off anytime in Settings.")}</strong>`
                  : html`<strong>${t("It’s on. Thank you!")}</strong
                      ><span class="invite-detail">${t("Turn off in Settings → Privacy.")}</span>`
            }</span
          >
        </span>
        ${
          ask
            ? html`<button
                  type="button"
                  class="primary-button compact"
                  ?disabled=${!this.ready || this.saving}
                  @click=${this.agree}
                >
                  ${t("Turn on")}
                </button>
                <button
                  type="button"
                  class="theme-notice-close"
                  aria-label=${t("Dismiss")}
                  ?disabled=${this.saving}
                  @click=${this.decline}
                >
                  ${icon("close")}
                </button>`
            : nothing
        }
      </div>
    </div>`;
  }
}
