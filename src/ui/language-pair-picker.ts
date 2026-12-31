import { LitElement, html, nothing } from "lit";
import { customElement, property, query } from "lit/decorators.js";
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
  @property() describedBy = "";
  @property({ attribute: "swap-hint-id" }) swapHintId = "";
  @query(".swap-hint") private swapHint?: HTMLElement;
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

  reposition() {
    this.querySelectorAll<LanguagePicker>("meowcal-language-picker").forEach((picker) =>
      picker.reposition(),
    );
  }

  dismiss() {
    this.querySelectorAll<LanguagePicker>("meowcal-language-picker").forEach((picker) =>
      picker.dismiss(),
    );
  }

  private swapReason(sourceIsTarget: boolean) {
    if (!this.source)
      return this.swapHintId
        ? t("Choose a source language before swapping.")
        : t("Choose the original subtitle language first.");
    if (!sourceIsTarget)
      return this.swapHintId
        ? t("Cannot swap. The source language is not a translation target.")
        : t("This source language is unavailable as a translation target.");
    if (this.sources.some(({ value }) => sameLanguage(value, this.target))) return "";
    return this.swapHintId
      ? t("Cannot swap. No reader for the target language.")
      : t("This target language has no available subtitle reader.");
  }

  protected render() {
    const sourceIsTarget = this.targets.some(({ value }) => sameLanguage(value, this.source));
    const reason = this.swapReason(sourceIsTarget);
    const hintId = !this.disabled && reason && this.swapHintId;
    const canSwap = !reason;
    const swap = this.island ? t("overlay.swap") : t("Swap languages");
    return html`<div class="language-card">
      <meowcal-language-picker
        side="source"
        .describedBy=${this.describedBy}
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
        title=${this.island || hintId ? nothing : canSwap ? swap : reason}
        data-island-tooltip=${this.island ? (canSwap ? swap : reason) : nothing}
        aria-describedby=${this.describedBy || hintId || nothing}
        aria-description=${canSwap || hintId || this.describedBy ? nothing : reason}
        ?disabled=${this.disabled}
        aria-disabled=${String(this.disabled || !canSwap)}
        @pointerenter=${(event: PointerEvent) => {
          if (event.pointerType === "mouse") this.swapHint?.showPopover();
        }}
        @pointerleave=${(event: PointerEvent) => {
          if (!(event.currentTarget as HTMLElement).matches(":focus-visible"))
            this.swapHint?.hidePopover();
        }}
        @focus=${(event: FocusEvent) => {
          if ((event.currentTarget as HTMLElement).matches(":focus-visible"))
            this.swapHint?.showPopover();
        }}
        @blur=${() => this.swapHint?.hidePopover()}
        @click=${() => {
          if (!this.disabled && canSwap) this.onSwap();
        }}
      >
        ${icon("swap")}
      </button>
      ${hintId ? html`<span id=${hintId} class="swap-hint" role="tooltip" popover="auto">${reason}</span>` : nothing}
      <meowcal-language-picker
        side="target"
        .describedBy=${this.describedBy}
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
