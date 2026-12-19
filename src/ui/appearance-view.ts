import { getLocale, t } from "../i18n";
import { html, type TemplateResult } from "lit";
import { styleMap } from "lit/directives/style-map.js";
import type { AppSettings } from "./contracts";
import { subtitlePreview } from "./subtitle-preview";
import { subtitleTextStyle } from "./subtitle-text";
import type { PlateInitialPosition } from "./contracts";
import "./choice-menu";

interface SubtitleStyleActions {
  onFontSize(value: number): void;
  onLightBackground(light: boolean): void;
  onPlateOpacity(percent: number): void;
  onPlateInitialPosition(position: PlateInitialPosition): void;
}

export function renderAppearance(
  settings: AppSettings,
  disabled: boolean,
  actions: SubtitleStyleActions,
): TemplateResult {
  const config = settings.overlay;
  const { FONT_SIZE_MIN, FONT_SIZE_MAX, clampFontSize, clampPlateOpacity } =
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
          <p>${t("Changes apply to live subtitles right away.")}</p>
        </header>

        <section class="subtitle-preview" aria-label=${t("Subtitle preview")}>
          <span
            class=${light ? "subtitle-plate light" : "subtitle-plate"}
            lang=${style.lang}
            dir=${style.dir}
            style=${styleMap({ fontSize: style.fontSize, fontFamily: style.fontFamily, "--plate-alpha": String(opacity / 100) })}
          >
            ${
              style.translate
                ? html`<span style=${styleMap({ display: "block", translate: style.translate })}
                    >${dialogue}</span
                  >`
                : dialogue
            }
          </span>
        </section>

        <fieldset class="list" ?disabled=${disabled} aria-label=${t("Subtitle appearance")}>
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
                @input=${(event: Event) =>
                  actions.onFontSize(Number((event.target as HTMLInputElement).value))}
              />
              <output>${fontSize} px</output>
            </span>
          </label>
          <div class="list-row">
            <span
              ><strong>${t("Background")}</strong
              ><small>${t("Light suits bright scenes")}</small></span
            >
            <div class="segmented" role="group" aria-label=${t("Subtitle background")}>
              <button
                type="button"
                aria-pressed=${String(!light)}
                @click=${() => actions.onLightBackground(false)}
              >
                ${t("Dark")}
              </button>
              <button
                type="button"
                aria-pressed=${String(light)}
                @click=${() => actions.onLightBackground(true)}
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
                @input=${(event: Event) =>
                  actions.onPlateOpacity(Number((event.target as HTMLInputElement).value))}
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
                actions.onPlateInitialPosition(value as PlateInitialPosition)}
            ></meowcal-choice-menu>
          </div>
        </fieldset>
        <p class="support-line">
          <button
            type="button"
            class="link-button"
            @click=${(event: Event) =>
              event.currentTarget?.dispatchEvent(
                new CustomEvent("show-tour", {
                  bubbles: true,
                  detail: { tour: "areas", origin: event.currentTarget },
                }),
              )}
          >
            ${t("See how several subtitle areas work")}
          </button>
        </p>
      </div>
    </main>
  `;
}
