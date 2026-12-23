import { LitElement, html, nothing } from "lit";
import { customElement, property } from "lit/decorators.js";
import { t } from "../i18n";
import { LocaleController } from "../i18n/lit-controller";
import { icon } from "./icons";
import { sameLanguage } from "./languages";
import { type Choice, type LanguageSide } from "./language-search";
import "./language-picker";
import type { LanguagePicker } from "./language-picker";

@customElement("meowcal-language-pair")
export class LanguagePairPicker extends LitElement {
  @property({ attribute: false }) sources: readonly Choice[] = [];
  @property({ attribute: false }) targets: readonly Choice[] = [];
  @property() source = "";
  @property() target = "";
  @property() blockedTarget = "";
  @property({ type: Boolean }) disabled = false;
  @property({ type: Boolean }) island = false;
  @property({ attribute: false }) onPick!: (side: LanguageSide, value: string) => void;
  @property({ attribute: false }) onSwap!: () => void;

  constructor() {
    super();
    new LocaleController(this);
  }

  protected createRenderRoot() {
    return this;
  }

  dismiss() {
    this.querySelectorAll<LanguagePicker>("meowcal-language-picker").forEach((picker) =>
      picker.dismiss(),
    );
  }

  protected render() {
    const sourceIsTarget = this.targets.some(({ value }) => sameLanguage(value, this.source));
    const canSwap =
      sourceIsTarget && this.sources.some(({ value }) => sameLanguage(value, this.target));
    const swap = this.island ? t("overlay.swap") : t("Swap languages");
    const reason = !this.source
      ? t("Choose the original subtitle language first.")
      : sourceIsTarget
        ? t("This target language has no available subtitle reader.")
        : t("This source language is unavailable as a translation target.");
    return html`<div class="language-card">
      <meowcal-language-picker
        side="source"
        .label=${this.island ? t("overlay.from") : t("Original subtitles")}
        .value=${this.source}
        .choices=${this.sources}
        .blocked=${!sourceIsTarget && this.island ? this.target : ""}
        ?disabled=${this.disabled}
        .onPick=${(value: string) => this.onPick("source", value)}
      ></meowcal-language-picker>
      <button
        type="button"
        class="language-swap"
        aria-label=${swap}
        title=${canSwap ? swap : reason}
        aria-description=${canSwap ? nothing : reason}
        ?disabled=${this.disabled}
        aria-disabled=${String(this.disabled || !canSwap)}
        @click=${() => {
          if (canSwap) this.onSwap();
        }}
      >
        ${icon("swap")}
      </button>
      <meowcal-language-picker
        side="target"
        .label=${this.island ? t("overlay.to") : t("Translate into")}
        .value=${this.target}
        .choices=${this.targets}
        .blocked=${this.blockedTarget}
        ?disabled=${this.disabled}
        .onPick=${(value: string) => this.onPick("target", value)}
      ></meowcal-language-picker>
    </div>`;
  }
}
declare global {
  interface HTMLElementTagNameMap {
    "meowcal-language-pair": LanguagePairPicker;
  }
}
