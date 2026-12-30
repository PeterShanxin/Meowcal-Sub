import { getLocale, t } from "../i18n";
import { html, type TemplateResult } from "lit";
import { styleMap } from "lit/directives/style-map.js";
import type { AppSettings, PlateInitialPosition } from "./contracts";
import { inkChoices } from "./ink-choices";
import { defaultSettings } from "./settings-defaults";
import type { HomeOverlayPatch } from "./settings-writer";
import { subtitlePreview } from "./subtitle-preview";
import { subtitleTextStyle } from "./subtitle-text";
import "./choice-menu";

/** The defaults of this page's settings, and of no others. */
function pageDefaults(): HomeOverlayPatch {
  const { fontSize, textColor, lightBackground, plateOpacity, plateInitialPosition } =
    defaultSettings.overlay;
  return { fontSize, textColor, lightBackground, plateOpacity, plateInitialPosition };
}

const valueOf = (event: Event) => Number((event.target as HTMLInputElement).value);

export function renderAppearance(
  settings: AppSettings,
  disabled: boolean,
  onChange: (patch: HomeOverlayPatch) => void,
): TemplateResult {
  const config = settings.overlay;
  const { FONT_SIZE_MIN, FONT_SIZE_MAX, clampFontSize, clampPlateOpacity, subtitleInk } =
    window.OverlayAppearance;
  const fontSize = clampFontSize(config.fontSize);
  const sample = subtitlePreview(settings.targetLanguage);
  const style = subtitleTextStyle(
    sample ? settings.targetLanguage : getLocale(),
    config.fontFamily,
    fontSize,
  );
  const dialogue = sample ?? t("Let’s not talk about the clock tower for now.");
  const ratio = (fontSize - FONT_SIZE_MIN) / (FONT_SIZE_MAX - FONT_SIZE_MIN);
  const light = config.lightBackground === true;
  const opacity = clampPlateOpacity(config.plateOpacity);

  return html`
    <main class="screen" aria-labelledby="appearance-title">
      <div class="page appearance-page">
        <header class="page-head">
          <h1 id="appearance-title" tabindex="-1">${t("Subtitle style")}</h1>
        </header>

        <section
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
              ${dialogue}
            </div>
          </div>
        </section>

        <fieldset class="list" ?disabled=${disabled} aria-label=${t("Subtitle text")}>
          <label class="list-row">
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
          </label>
          <div class="list-row">
            <strong id="text-color-title">${t("Text color")}</strong>
            <div class="ink-choices" role="radiogroup" aria-labelledby="text-color-title">
              ${inkChoices(
                { textColor: config.textColor, lightBackground: light },
                { name: "text-color" },
                (textColor) => onChange({ textColor }),
              )}
            </div>
          </div>
        </fieldset>
        <fieldset class="list" ?disabled=${disabled} aria-label=${t("Subtitle background")}>
          <div class="list-row">
            <strong>${t("Background")}</strong>
            <div class="segmented" role="group" aria-label=${t("Background")}>
              <button
                type="button"
                aria-pressed=${String(!light)}
                @click=${() => onChange({ lightBackground: false })}
              >
                ${t("Dark")}
              </button>
              <button
                type="button"
                aria-pressed=${String(light)}
                @click=${() => onChange({ lightBackground: true })}
              >
                ${t("Light")}
              </button>
            </div>
          </div>
          <label class="list-row">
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
          </label>
        </fieldset>

        <h2 class="group-label" id="plate-position-title">${t("Subtitle position")}</h2>
        <fieldset class="list" ?disabled=${disabled} aria-labelledby="plate-position-title">
          <div class="list-row">
            <span
              ><strong>${t("Where subtitles first appear")}</strong
              ><small>${t("Subtitles you drag stay where you put them.")}</small></span
            >
            <meowcal-choice-menu
              .label=${t("Where subtitles first appear")}
              .value=${config.plateInitialPosition ?? "below"}
              .choices=${[
                { value: "below", name: t("Below the subtitle area") },
                { value: "above", name: t("Above the subtitle area") },
                {
                  value: "cover",
                  name: t("Over the subtitle area"),
                  detail: t("Hides the original subtitles"),
                },
              ]}
              ?disabled=${disabled}
              .onPick=${(value: string) =>
                onChange({ plateInitialPosition: value as PlateInitialPosition })}
            ></meowcal-choice-menu>
          </div>
        </fieldset>

        <button
          class="secondary-button appearance-reset"
          type="button"
          ?disabled=${disabled}
          @click=${() => onChange(pageDefaults())}
        >
          ${t("Reset to defaults")}
        </button>
      </div>
    </main>
  `;
}
