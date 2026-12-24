import { render as renderHtml } from "lit";
import { t } from "../i18n/index";
import { inkChoices } from "../ui/ink-choices";
import type { TranslationIsland } from "./translation-island";

export interface SubtitleStyle {
  fontSize: number;
  textColor: string;
  lightBackground: boolean;
  plateOpacity: number;
}

export type StyleEdit =
  | { kind: "fontSize"; value: number }
  | { kind: "textColor"; value: string }
  | { kind: "lightBackground"; value: boolean }
  | { kind: "plateOpacity"; value: number };

export interface StylePanelOptions {
  /** The style the plate shows now. */
  read(): SubtitleStyle;
  /** Shows a value on the plate while a control moves. */
  preview(edit: StyleEdit): void;
  /** Saves a value once the control settles. */
  commit(edit: StyleEdit): void;
  openChanged(open: boolean): void;
}

type View = ReturnType<TranslationIsland["view"]>;

function setRatio(slider: HTMLInputElement) {
  const min = Number(slider.min),
    max = Number(slider.max);
  slider.style.setProperty("--ratio", String((Number(slider.value) - min) / (max - min)));
}

/**
 * The gear turns the island into the subtitle style panel, the way the pair
 * button turns it into the language picker: the island changes shape in place
 * and the main window stays where it is.
 */
export function setupStylePanel(
  face: HTMLElement,
  model: TranslationIsland,
  render: () => void,
  options: StylePanelOptions,
) {
  const find = <T extends HTMLElement>(selector: string) => face.querySelector<T>(selector)!;
  const gear = find<HTMLButtonElement>("#settings-button");
  const panel = find("#island-style");
  const size = find<HTMLInputElement>("#island-font-size");
  const sizeValue = find("#island-font-size-value");
  const opacity = find<HTMLInputElement>("#island-plate-opacity");
  const opacityValue = find("#island-plate-opacity-value");
  const colors = find(".ink-choices");
  const plates = [...panel.querySelectorAll<HTMLInputElement>('input[name="island-plate"]')];
  const { FONT_SIZE_MIN, FONT_SIZE_MAX } = window.OverlayAppearance;
  Object.assign(size, { min: String(FONT_SIZE_MIN), max: String(FONT_SIZE_MAX) });
  let open = false;

  function sync(style: SubtitleStyle) {
    size.value = String(style.fontSize);
    opacity.value = String(style.plateOpacity);
    setRatio(size);
    setRatio(opacity);
    sizeValue.textContent = `${style.fontSize} px`;
    opacityValue.textContent = `${style.plateOpacity}%`;
    for (const plate of plates) plate.checked = (plate.value === "light") === style.lightBackground;
    const pick = (value: string) => choose({ kind: "textColor", value });
    const group = { name: "island-ink", sample: t("overlay.textSample") };
    renderHtml(inkChoices(style, group, pick), colors);
  }

  /** A choice takes effect and is saved at once. */
  function choose(edit: StyleEdit) {
    options.preview(edit);
    options.commit(edit);
    sync(options.read());
  }

  function close(restoreFocus: boolean) {
    if (panel.hidden) return;
    model.closePanel();
    render();
    if (restoreFocus && !gear.hidden) gear.focus({ preventScroll: true });
  }

  gear.onclick = () => {
    if (!panel.hidden) return close(true);
    model.openStyle(performance.now());
    render();
    size.focus({ preventScroll: true });
  };
  find("#island-style-close").onclick = () => close(true);
  size.oninput = () => {
    sizeValue.textContent = `${size.value} px`;
    setRatio(size);
    options.preview({ kind: "fontSize", value: Number(size.value) });
  };
  size.onchange = () => options.commit({ kind: "fontSize", value: Number(size.value) });
  opacity.oninput = () => {
    opacityValue.textContent = `${opacity.value}%`;
    setRatio(opacity);
    options.preview({ kind: "plateOpacity", value: Number(opacity.value) });
  };
  opacity.onchange = () => options.commit({ kind: "plateOpacity", value: Number(opacity.value) });
  for (const plate of plates) {
    plate.onchange = () => choose({ kind: "lightBackground", value: plate.value === "light" });
  }
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !panel.hidden) {
      event.preventDefault();
      close(true);
    }
  });
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (!face.parentElement?.contains(event.target as Node)) close(false);
    },
    true,
  );
  window.addEventListener("blur", () => close(false));

  return function paint(view: View) {
    panel.hidden = view.kind !== "style";
    gear.setAttribute("aria-expanded", String(!panel.hidden));
    if (!panel.hidden) sync(options.read());
    if (open !== !panel.hidden) {
      open = !panel.hidden;
      options.openChanged(open);
    }
  };
}
