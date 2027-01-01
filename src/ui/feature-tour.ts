import { LitElement, html, nothing } from "lit";
import { customElement, property, query, state } from "lit/decorators.js";
import { LocaleController } from "../i18n/lit-controller";
import { t } from "../i18n";
import { tourScene } from "./feature-tour-scenes";
import { completeTour, type TourName } from "./feature-tour-state";
import { tours } from "./feature-tour-steps";
import { showModalFrom } from "./motion";
import "../styles/feature-tour.css";

/**
 * A short tour of one feature: opened once when it becomes useful, and again
 * from Settings.
 */
@customElement("meowcal-feature-tour")
export class FeatureTour extends LitElement {
  @property({ attribute: false }) onEnable!: () => void;
  /** Whether finding subtitles is already on, so the tour need not offer it. */
  @property({ type: Boolean }) finding = false;
  /** Whether the tour opened over Home, where the other features are not in sight. */
  @property({ type: Boolean }) fromHome = false;
  @state() private tour: TourName = "find";
  @query("dialog") private dialog!: HTMLDialogElement;
  @state() private step = 0;
  private onSkip?: () => void;

  constructor() {
    super();
    new LocaleController(this);
  }

  protected createRenderRoot() {
    return this;
  }

  /** `onSkip` takes a user who skips the explanation on to what it explains. */
  async open(tour: TourName, origin: Element | null = null, onSkip?: () => void): Promise<void> {
    this.tour = tour;
    this.onSkip = onSkip;
    this.step = 0;
    await this.updateComplete;
    if (!this.dialog.open) showModalFrom(this.dialog, origin);
    this.focusPrimary();
  }

  private async go(step: number) {
    this.step = step;
    await this.updateComplete;
    this.focusPrimary();
  }

  private focusPrimary() {
    this.querySelector<HTMLElement>(".primary-button")?.focus();
  }

  /** Seen before it closes: Home may update before the dialog reports the close. */
  private close() {
    completeTour(this.tour);
    this.dialog.close();
  }

  private finish(enable: boolean) {
    this.close();
    if (enable) this.onEnable();
  }

  private skip() {
    this.close();
    this.onSkip?.();
  }

  private more() {
    this.close();
    this.dispatchEvent(new Event("show-features"));
  }

  protected render() {
    const steps = tours[this.tour];
    const { title, tag, body, scene } = steps[this.step];
    const last = this.step === steps.length - 1;
    const offers = this.tour === "find" && !this.finding;
    return html`<dialog
      class="feedback-confirm feature-tour"
      aria-labelledby="feature-tour-title"
      aria-describedby="feature-tour-body"
      @close=${() => completeTour(this.tour)}
    >
      <header class="feedback-header">
        <h2 id="feature-tour-title">
          ${t(title)}${tag ? html`<span class="title-tag">${t(tag)}</span>` : nothing}
        </h2>
      </header>
      ${tourScene(scene)}
      <div class="feedback-confirm-body">
        <p class="tour-step">
          ${t("Step {step} of {total}", { step: this.step + 1, total: steps.length })}
        </p>
        <p id="feature-tour-body" class="tour-text">${t(body)}</p>
      </div>
      <footer>
        ${
          !last
            ? html`<button type="button" class="link-button" @click=${this.skip}>
                ${t("Skip")}
              </button>`
            : this.fromHome
              ? html`<button type="button" class="link-button" @click=${this.more}>
                  ${t("More features")}
                </button>`
              : nothing
        }
        ${
          this.step > 0
            ? html`<button
                type="button"
                class="secondary-button"
                @click=${() => void this.go(this.step - 1)}
              >
                ${t("Back")}
              </button>`
            : nothing
        }
        ${
          !last
            ? nothing
            : offers
              ? html`<button
                    type="button"
                    class="secondary-button"
                    @click=${() => this.finish(false)}
                  >
                    ${t("Maybe later")}
                  </button>
                  <button
                    type="button"
                    class="primary-button compact"
                    @click=${() => this.finish(true)}
                  >
                    ${t("Turn it on")}
                  </button>`
              : html`<button
                  type="button"
                  class="primary-button compact"
                  @click=${() => this.finish(false)}
                >
                  ${t("Done")}
                </button>`
        }
        ${
          last
            ? nothing
            : html`<button
                type="button"
                class="primary-button compact"
                @click=${() => void this.go(this.step + 1)}
              >
                ${t("Next")}
              </button>`
        }
      </footer>
    </dialog>`;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "meowcal-feature-tour": FeatureTour;
  }
}
