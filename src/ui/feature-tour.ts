import { LitElement, html, nothing } from "lit";
import { customElement, property, query, state } from "lit/decorators.js";
import { LocaleController } from "../i18n/lit-controller";
import { t } from "../i18n";
import { completeFeatureTour } from "./feature-tour-state";
import { showModalFrom } from "./motion";
import "../styles/feature-tour.css";

const steps = [
  {
    title: "Meowcal can now find subtitles for you",
    body: "Press Start and Meowcal looks over your screen and follows up to two subtitle areas. It translates each one as soon as it finds it, and drops it again if it turns out not to be a subtitle.",
  },
  {
    title: "You stay in control",
    body: "Draw, move or remove areas whenever you like. To show two translations together, drag one onto the other.",
  },
  {
    title: "Try it",
    body: "Finding subtitles automatically is off by default and marked Beta. Turn it on now, or later in Settings.",
  },
] as const;

/** A short first-run tour of automatic subtitle finding, shown once. */
@customElement("meowcal-feature-tour")
export class FeatureTour extends LitElement {
  @property({ attribute: false }) onEnable!: () => void;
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

  async open(origin: Element | null = null): Promise<void> {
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
    const { title, body } = steps[this.step];
    const last = this.step === steps.length - 1;
    return html`<dialog
      class="feedback-confirm feature-tour"
      aria-labelledby="feature-tour-title"
      aria-describedby="feature-tour-body"
      @close=${completeFeatureTour}
    >
      <header class="feedback-header">
        <h2 id="feature-tour-title">${t(title)}</h2>
      </header>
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
          last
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
