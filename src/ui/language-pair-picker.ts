import { LocaleController } from "../i18n/lit-controller";
import { t } from "../i18n";
import { LitElement, html, nothing, type PropertyValues } from "lit";
import { customElement, property, query, state } from "lit/decorators.js";
import { islandTiming, prefersReducedMotion } from "../scripts/island-motion";
import { icon } from "./icons";
import {
  canSwap,
  languageLabel,
  sourceLanguages,
  targetLanguages,
  sameLanguage,
} from "./languages";

export type LanguageSide = "source" | "target";

/**
 * Home's language pair: one line that opens in place into the two lists, the
 * way the translation island opens its language picker.
 */
@customElement("meowcal-language-pair")
export class LanguagePairPicker extends LitElement {
  @property() source = "";
  @property() target = "";
  @property({ type: Boolean }) disabled = false;
  @property({ attribute: false }) onPick: (side: LanguageSide, value: string) => void = () => {};
  @state() private open = false;
  @query(".language-card") private card!: HTMLElement;
  private closedHeight = 0;

  constructor() {
    super();
    new LocaleController(this);
  }

  protected createRenderRoot(): HTMLElement {
    return this;
  }

  connectedCallback(): void {
    super.connectedCallback();
    document.addEventListener("pointerdown", this.dismiss, true);
  }

  disconnectedCallback(): void {
    document.removeEventListener("pointerdown", this.dismiss, true);
    super.disconnectedCallback();
  }

  private readonly dismiss = (event: PointerEvent) => {
    if (this.open && !this.contains(event.target as Node)) this.open = false;
  };

  private toggle(): void {
    this.open = !this.open;
  }

  private swap(): void {
    const { source, target } = this;
    this.onPick("source", target);
    this.onPick("target", source);
  }

  private keydown(event: KeyboardEvent): void {
    if (event.key !== "Escape" || !this.open) return;
    event.preventDefault();
    this.open = false;
    this.querySelector<HTMLElement>(".language-pill")?.focus();
  }

  protected willUpdate(changed: PropertyValues): void {
    if (this.disabled) this.open = false;
    if (changed.has("open") && this.card) this.closedHeight = this.card.offsetHeight;
  }

  protected updated(changed: PropertyValues): void {
    if (!changed.has("open") || changed.get("open") === undefined) return;
    const from = this.closedHeight;
    const to = this.card.offsetHeight;
    if (this.open) this.querySelector<HTMLInputElement>(".language-lists input:checked")?.focus();
    const motion = islandTiming(prefersReducedMotion(), !this.open);
    if (motion.duration)
      this.card.animate([{ height: `${from}px` }, { height: `${to}px` }], motion);
  }

  private column(side: LanguageSide, heading: string) {
    const value = side === "source" ? this.source : this.target;
    return html`
      <div class="language-column" role="radiogroup" aria-labelledby=${`language-${side}`}>
        <span id=${`language-${side}`}>${heading}</span>
        ${(side === "source" ? sourceLanguages : targetLanguages).map(
          (language) => html`
            <label class="language-option">
              <input
                type="radio"
                name=${`language-${side}`}
                .value=${language}
                .checked=${sameLanguage(language, value)}
                @change=${() => this.onPick(side, language)}
              />
              <span>${languageLabel(language)}</span>${icon("check", "language-check")}
            </label>
          `,
        )}
      </div>
    `;
  }

  protected render() {
    return html`
      <div class="language-card" data-open=${this.open ? "true" : nothing} @keydown=${this.keydown}>
        <button
          type="button"
          class="language-pill"
          aria-expanded=${String(this.open)}
          aria-controls="language-lists"
          ?disabled=${this.disabled}
          @click=${this.toggle}
        >
          <span class="language-pill-label">${t("Translation languages")}</span>
          <span class="language-pill-pair">
            <span>${languageLabel(this.source)}</span>${icon("arrow-right")}<span
              >${languageLabel(this.target)}</span
            >
          </span>
          ${icon("chevron-down", "language-chevron")}
        </button>
        ${
          this.open
            ? html`<div class="language-lists" id="language-lists">
                ${this.column("source", t("Original subtitles"))}
                <button
                  type="button"
                  class="language-swap"
                  aria-label=${t("Swap languages")}
                  title=${canSwap(this.source, this.target) ? t("Swap languages") : t("Swapping requires a subtitle reader for the new source language.")}
                  ?disabled=${!canSwap(this.source, this.target)}
                  @click=${this.swap}
                >
                  ${icon("swap")}
                </button>
                ${this.column("target", t("Translate into"))}
              </div>`
            : nothing
        }
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    "meowcal-language-pair": LanguagePairPicker;
  }
}
