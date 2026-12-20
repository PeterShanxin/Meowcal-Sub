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
 * A short tour of one feature: offered once, and opened again from Settings.
 */
@customElement("meowcal-feature-tour")
export class FeatureTour extends LitElement {
  @property({ attribute: false }) onEnable!: () => void;
  /** Whether finding subtitles is already on, so the tour need not offer it. */
  @property({ type: Boolean }) finding = false;
  @state() private tour: TourName = "find";
  @query("dialog") private dialog!: HTMLDialogElement;
  @state() private step = 0;

  constructor() {
    super();
    new LocaleController(this);
  }

  protected createRenderRoot() {
    return this;
  }

  get isOpen(): boolean {
    return Boolean(this.dialog?.open);
  }

  async open(tour: TourName, origin: Element | null = null): Promise<void> {
    this.tour = tour;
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

  private finish(enable: boolean) {
    this.dialog.close();
    if (enable) this.onEnable();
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
      @close=${() => {
        completeTour(this.tour);
        this.dispatchEvent(new CustomEvent<TourName>("tour-closed", { detail: this.tour }));
      }}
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
          last
            ? nothing
            : html`<button type="button" class="link-button" @click=${() => this.finish(false)}>
                ${t("Skip")}
              </button>`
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
