import { getLocale, t } from "../i18n";
import { html, svg, type TemplateResult } from "lit";
import { styleMap } from "lit/directives/style-map.js";
import type { AppSettings, PlateInitialPosition } from "./contracts";
import { inkChoices } from "./ink-choices";
import { defaultSettings } from "./settings-defaults";
import type { HomeOverlayPatch } from "./settings-writer";
import { subtitlePreview } from "./subtitle-preview";
import { subtitleTextStyle } from "./subtitle-text";
import "./choice-menu";

type Change = (patch: HomeOverlayPatch) => void;

/** The defaults of this page's settings, and of no others. */
function pageDefaults(): HomeOverlayPatch {
  const { fontSize, textColor, lightBackground, plateOpacity, plateInitialPosition } =
    defaultSettings.overlay;
  return { fontSize, textColor, lightBackground, plateOpacity, plateInitialPosition };
}

const valueOf = (event: Event) => Number((event.target as HTMLInputElement).value);

const places = (): { value: PlateInitialPosition; name: string; detail?: string }[] => [
  { value: "below", name: t("Below the subtitle area") },
  { value: "above", name: t("Above the subtitle area") },
  {
    value: "cover",
    name: t("Over the subtitle area"),
    detail: t("Hides the original subtitles"),
  },
];

/** The controls of the Subtitle style page. Each theme lays them out in its own way. */
export function appearanceParts(settings: AppSettings, disabled: boolean, onChange: Change) {
  const config = settings.overlay;
  const { FONT_SIZE_MIN, FONT_SIZE_MAX, clampFontSize, clampPlateOpacity, subtitleInk } =
    window.OverlayAppearance;
  const fontSize = clampFontSize(config.fontSize);
  const ratio = (fontSize - FONT_SIZE_MIN) / (FONT_SIZE_MAX - FONT_SIZE_MIN);
  const light = config.lightBackground === true;
  const opacity = clampPlateOpacity(config.plateOpacity);
  const position = config.plateInitialPosition ?? "below";

  const preview = () => {
    const sample = subtitlePreview(settings.targetLanguage);
    const style = subtitleTextStyle(
      sample ? settings.targetLanguage : getLocale(),
      config.fontFamily,
      fontSize,
    );
    return html`<section
      class=${light ? "subtitle-preview light" : "subtitle-preview"}
      style=${styleMap({ "--plate-alpha": String(opacity / 100) })}
      aria-label=${t("Subtitle preview")}
    >
      <div class="plate-card">
        <div
          class="subtitle-text"
          lang=${style.lang}
          dir=${style.dir}
          style=${styleMap({
            fontSize: style.fontSize,
            fontFamily: style.fontFamily,
            translate: style.translate,
            color: subtitleInk({ textColor: config.textColor, lightBackground: light }),
          })}
        >
          ${sample ?? t("Let’s not talk about the clock tower for now.")}
        </div>
      </div>
    </section>`;
  };

  const textSize = () =>
    html`<label class="list-row">
      <strong>${t("Text size")}</strong>
      <span class="slider-control">
        <input
          class="slider"
          type="range"
          min=${FONT_SIZE_MIN}
          max=${FONT_SIZE_MAX}
          step="1"
          style=${`--ratio:${ratio}`}
          .value=${String(fontSize)}
          @input=${(event: Event) => onChange({ fontSize: valueOf(event) })}
        />
        <output>${fontSize} px</output>
      </span>
    </label>`;

  const textColor = () =>
    html`<div class="list-row">
      <strong id="text-color-title">${t("Text color")}</strong>
      <div class="ink-choices" role="radiogroup" aria-labelledby="text-color-title">
        ${inkChoices(
          { textColor: config.textColor, lightBackground: light },
          { name: "text-color" },
          (textColor) => onChange({ textColor }),
        )}
      </div>
    </div>`;

  const shade = (name: string, value: boolean) =>
    html`<button
      type="button"
      data-shade=${value ? "light" : "dark"}
      aria-pressed=${String(light === value)}
      @click=${() => onChange({ lightBackground: value })}
    >
      ${name}
    </button>`;

  const background = () =>
    html`<div class="list-row">
      <strong>${t("Background")}</strong>
      <div class="segmented" role="group" aria-label=${t("Subtitle background")}>
        ${shade(t("Dark"), false)} ${shade(t("Light"), true)}
      </div>
    </div>`;

  const backgroundOpacity = () =>
    html`<label class="list-row">
      <strong>${t("Background opacity")}</strong>
      <span class="slider-control">
        <input
          class="slider"
          type="range"
          min="0"
          max="100"
          step="1"
          style=${`--ratio:${opacity / 100}`}
          .value=${String(opacity)}
          @input=${(event: Event) => onChange({ plateOpacity: valueOf(event) })}
        />
        <output>${opacity}%</output>
      </span>
    </label>`;

  const positionMenu = () =>
    html`<meowcal-choice-menu
      .label=${t("Where subtitles first appear")}
      .value=${position}
      .choices=${places()}
      ?disabled=${disabled}
      .onPick=${(value: string) =>
        onChange({ plateInitialPosition: value as PlateInitialPosition })}
    ></meowcal-choice-menu>`;

  /** The same choice as three pictures of a film. */
  const positionPictures = (picture: (place: PlateInitialPosition) => TemplateResult) =>
    html`<div class="list-row place-row">
      <strong id="place-title">${t("Where subtitles first appear")}</strong>
      <div class="place-choices" role="radiogroup" aria-labelledby="place-title">
        ${places().map(
          ({ value, name }) =>
            html`<label class="place-choice">
              <input
                type="radio"
                name="plate-place"
                .checked=${position === value}
                @change=${() => onChange({ plateInitialPosition: value })}
              />
              <span class="place-picture" aria-hidden="true">${picture(value)}</span>
              <span>${name}</span>
            </label>`,
        )}
      </div>
    </div>`;

  const reset = () =>
    html`<button
      class="secondary-button appearance-reset"
      type="button"
      ?disabled=${disabled}
      @click=${() => onChange(pageDefaults())}
    >
      ${t("Reset to defaults")}
    </button>`;

  return {
    preview,
    textSize,
    textColor,
    background,
    backgroundOpacity,
    positionMenu,
    positionPictures,
    reset,
  };
}

const lines: Record<PlateInitialPosition, [plate: number, original: number | null]> = {
  below: [34, 25],
  above: [14, 33],
  cover: [28, null],
};

/** Minimal's picture of a place: the film's own line, and the translation as a bar. */
export function placeDiagram(place: PlateInitialPosition): TemplateResult {
  const [plate, original] = lines[place];
  return html`<svg viewBox="0 0 88 52" fill="none" focusable="false">
    ${original === null ? null : svg`<path class="place-original" d="M27 ${original}h34" />`}
    <rect class="place-plate" x="20" y=${plate} width="48" height="10" rx="2" />
  </svg>`;
}
