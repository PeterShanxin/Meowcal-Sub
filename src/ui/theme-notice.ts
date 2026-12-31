import { html, LitElement } from "lit";
import { customElement, property } from "lit/decorators.js";
import { t } from "../i18n";
import { LocaleController } from "../i18n/lit-controller";
import "./home-art";
import { icon } from "./icons";
import {
  resolveTheme,
  systemPrefersLight,
  type AppearancePreferences,
  type ThemeNotice,
} from "./theme";
import "../styles/theme-notice.css";

/** The notice stays for the rest of the run it first appears in, unless closed. */
let open = false;

/** Whether an earlier user, still on their own look, is due the one-time notice. */
export function showsThemeNotice({ family, origin, notice }: AppearancePreferences): boolean {
  return family === "classic" && origin === "kept" && (open || notice === "none");
}

/**
 * Tells an earlier user, once, that there are new themes. It counts as shown when
 * it is actually on screen, not while another notice holds its place.
 */
@customElement("meowcal-theme-notice")
export class ThemeNoticeElement extends LitElement {
  @property({ attribute: false }) appearance!: AppearancePreferences;
  @property({ attribute: false }) onOutcome!: (outcome: ThemeNotice) => void;
  @property({ attribute: false }) onClose!: () => void;
  private seen?: IntersectionObserver;

  constructor() {
    super();
    new LocaleController(this);
  }

  protected createRenderRoot() {
    return this;
  }

  protected firstUpdated() {
    if (open) return;
    this.seen = new IntersectionObserver((entries) => {
      if (document.visibilityState !== "visible" || !entries.some((e) => e.isIntersecting)) return;
      this.seen?.disconnect();
      open = true;
      this.onOutcome("shown");
    });
    this.seen.observe(this);
  }

  disconnectedCallback() {
    this.seen?.disconnect();
    super.disconnectedCallback();
  }

  private readonly explore = () => {
    open = false;
    this.onOutcome("explored");
  };

  private readonly close = () => {
    open = false;
    this.onClose();
  };

  protected render() {
    const light = resolveTheme(this.appearance, systemPrefersLight()) === "porcelain";
    return html`<div class="theme-notice" role="status">
      <span
        class="theme-notice-art"
        data-theme=${light ? "sketch-light" : "sketch-dark"}
        aria-hidden="true"
        ><meowcal-art name="popcorn"></meowcal-art
      ></span>
      <p>${t("Two new themes: Sketch and Minimal")}</p>
      <button type="button" class="secondary-button compact" @click=${this.explore}>
        ${t("Explore themes")}
      </button>
      <button
        type="button"
        class="theme-notice-close"
        aria-label=${t("Dismiss")}
        @click=${this.close}
      >
        ${icon("close")}
      </button>
    </div>`;
  }
}
