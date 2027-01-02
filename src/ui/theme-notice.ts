import { html, LitElement } from "lit";
import { customElement, property } from "lit/decorators.js";
import { t } from "../i18n";
import { LocaleController } from "../i18n/lit-controller";
import "./home-art";
import type { UiSnapshot } from "./contracts";
import { dueTour, guidesOpened, tourSeen } from "./feature-tour-state";
import { icon } from "./icons";
import { promptTurn } from "./prompt-turn";
import {
  resolveTheme,
  systemPrefersLight,
  type AppearancePreferences,
  type ThemeNotice,
} from "./theme";
import "../styles/theme-notice.css";

/** The notice stays for the rest of the run it first appears in, unless closed. */
let open = false;

/**
 * Whether the one-time notice is due: for an earlier user still on their own look,
 * and for a new user who has not picked a theme, once the tours are behind them.
 */
export function themeNoticeDue(snapshot: UiSnapshot): boolean {
  const { family, origin, notice } = snapshot.settings.appearance;
  const earlier = origin === "kept" && family === "classic";
  const newcomer = origin === "default" && tourSeen("areas") && tourSeen("find");
  if (!earlier && !newcomer) return false;
  return open || (notice === "none" && !dueTour(snapshot) && !guidesOpened());
}

export function showsThemeNotice(snapshot: UiSnapshot): boolean {
  return themeNoticeDue(snapshot) && (open || promptTurn.free("themes"));
}

/**
 * Says once that there are several themes. It counts as shown when it is actually
 * on screen.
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
    promptTurn.take("themes");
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
      <p>
        ${
          this.appearance.origin === "kept"
            ? t("Two new themes: Sketch and Minimal")
            : t("Meowcal Sub has three themes")
        }
      </p>
      <button type="button" class="secondary-button compact" @click=${this.explore}>
        ${t("Take a look")}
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
