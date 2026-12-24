import { html, type TemplateResult } from "lit";
import { t } from "../i18n";
import { icon } from "./icons";

export function gpuDetectionRow(
  checked: boolean,
  onChange: (enabled: boolean) => void,
): TemplateResult {
  function hint(event: Event): HTMLElement {
    return (event.currentTarget as HTMLElement).querySelector<HTMLElement>("[popover]")!;
  }

  return html`
    <div
      class="list-row ocr-gpu-row"
      @pointerenter=${(e: PointerEvent) => {
        if (e.pointerType === "mouse") hint(e).showPopover();
      }}
      @pointerleave=${(e: PointerEvent) => {
        if (
          e.pointerType === "mouse" &&
          !(e.currentTarget as HTMLElement).matches(":has(:focus-visible)")
        )
          hint(e).hidePopover();
      }}
      @focusin=${(e: FocusEvent) => {
        if ((e.target as HTMLElement).matches(":focus-visible")) hint(e).showPopover();
      }}
      @focusout=${(e: FocusEvent) => hint(e).hidePopover()}
    >
      <span>
        <strong>
          <label for="ocr-gpu">${t("GPU acceleration for OCR")}</label
          ><button
            class="info-hint ocr-gpu-help"
            type="button"
            aria-label=${t("About GPU acceleration for OCR")}
            aria-describedby="ocr-gpu-note"
            popovertarget="ocr-gpu-note"
            popovertargetaction="show"
          >
            ${icon("info")}
          </button>
        </strong>
        <small>${t("For select two- and four-area layouts")}</small>
      </span>
      <input
        id="ocr-gpu"
        class="switch"
        type="checkbox"
        role="switch"
        aria-describedby="ocr-gpu-note"
        .checked=${checked}
        @change=${(e: Event) => onChange((e.target as HTMLInputElement).checked)}
      />
      <span id="ocr-gpu-note" role="tooltip" popover="auto">
        ${t("With GPU translation on an RTX 5060 Laptop GPU, PP-OCRv6 can detect text faster in multiple areas. This uses more RAM and video memory. Otherwise OCR uses the CPU.")}
      </span>
    </div>
  `;
}
