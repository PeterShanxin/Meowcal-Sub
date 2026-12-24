import { html, type TemplateResult } from "lit";
import { t } from "../i18n";
import { icon } from "./icons";

type Change = (enabled: boolean) => void;

export function gpuDetectionRow(checked: boolean, cpuOnly: boolean, onChange: Change) {
  return accelerationRow(
    "ocr-gpu",
    t("GPU text detection"),
    cpuOnly
      ? t("Paused by CPU compatibility mode in Engine")
      : t("For select two- and four-area layouts"),
    t("About GPU text detection"),
    t(
      "On supported GPUs, PP-OCRv6 can detect text faster in multiple areas. It uses more RAM and video memory. If unavailable, detection falls back to the CPU.",
    ),
    checked,
    onChange,
  );
}

export function cpuCompatibilityRow(checked: boolean, onChange: Change) {
  return accelerationRow(
    "cpu-compatibility",
    t("CPU compatibility mode"),
    t("Use only the CPU for translation and text detection"),
    t("About CPU compatibility mode"),
    t(
      "Try this if translations look wrong or the app stalls. It restarts the engine on the CPU and pauses GPU text detection without changing your preference.",
    ),
    checked,
    onChange,
  );
}

function accelerationRow(
  id: string,
  label: string,
  description: string,
  about: string,
  detail: string,
  checked: boolean,
  onChange: Change,
): TemplateResult {
  const note = id + "-note";
  function hint(event: Event): HTMLElement {
    return (event.currentTarget as HTMLElement).querySelector<HTMLElement>("[popover]")!;
  }

  return html`
    <div
      class="list-row acceleration-row"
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
          <label for=${id}>${label}</label
          ><button
            class="info-hint acceleration-help"
            type="button"
            aria-label=${about}
            aria-describedby=${note}
            popovertarget=${note}
            popovertargetaction="show"
          >
            ${icon("info")}
          </button>
        </strong>
        <small>${description}</small>
      </span>
      <input
        id=${id}
        class="switch"
        type="checkbox"
        role="switch"
        aria-describedby=${note}
        .checked=${checked}
        @change=${(e: Event) => onChange((e.target as HTMLInputElement).checked)}
      />
      <span id=${note} role="tooltip" popover="auto"> ${detail} </span>
    </div>
  `;
}
