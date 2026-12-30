import { t } from "../i18n";
import { html, type TemplateResult } from "lit";
import { appearanceParts, placeDiagram } from "./appearance-parts";
import type { AppSettings } from "./contracts";
import type { HomeOverlayPatch } from "./settings-writer";
import type { ThemeFamily } from "./theme";
import "./home-art";

type Parts = ReturnType<typeof appearanceParts>;

const heading = () => html`<h1 id="appearance-title" tabindex="-1">${t("Subtitle style")}</h1>`;

/** Classic: one list, and the place in a menu below it. */
const classicPage = (parts: Parts, disabled: boolean) =>
  html`<div class="page appearance-page">
    <header class="page-head">${heading()}</header>
    ${parts.preview()}
    <fieldset class="list" ?disabled=${disabled} aria-label=${t("Subtitle appearance")}>
      ${parts.textSize()} ${parts.textColor()} ${parts.background()} ${parts.backgroundOpacity()}
    </fieldset>
    <h2 class="group-label" id="plate-position-title">${t("Subtitle position")}</h2>
    <fieldset class="list" ?disabled=${disabled} aria-labelledby="plate-position-title">
      <div class="list-row">
        <span
          ><strong>${t("Where subtitles first appear")}</strong
          ><small>${t("Subtitles you drag stay where you put them.")}</small></span
        >
        ${parts.positionMenu()}
      </div>
    </fieldset>
    ${parts.reset()}
  </div>`;

/** Sketch: a small cinema. The preview hangs on the wall and the audience looks at it. */
const sketchPage = (parts: Parts, disabled: boolean) =>
  html`<div class="page style-sketch">
    <header class="page-head">${heading()}</header>
    <div class="style-cinema">
      ${parts.preview()}
      <meowcal-art name="audience"></meowcal-art>
    </div>
    <fieldset class="style-controls" ?disabled=${disabled} aria-label=${t("Subtitle appearance")}>
      <div class="style-column">${parts.textSize()} ${parts.textColor()}</div>
      <div class="style-column">${parts.background()} ${parts.backgroundOpacity()}</div>
      ${parts.positionPictures(
        (place) => html`<meowcal-art name=${`place-${place}`}></meowcal-art>`,
      )}
    </fieldset>
    ${parts.reset()}
  </div>`;

/** Minimal: the film fills the top, and what changes its subtitle sits on the seam. */
const minimalPage = (parts: Parts, disabled: boolean) =>
  html`<div class="style-minimal">
    ${heading()} ${parts.preview()}
    <fieldset class="style-controls" ?disabled=${disabled} aria-label=${t("Subtitle appearance")}>
      <div class="style-seam">${parts.textColor()} ${parts.background()}</div>
      ${parts.textSize()} ${parts.backgroundOpacity()} ${parts.positionPictures(placeDiagram)}
    </fieldset>
    ${parts.reset()}
  </div>`;

const pages = { classic: classicPage, sketch: sketchPage, minimal: minimalPage };

export function renderAppearance(
  settings: AppSettings,
  family: ThemeFamily,
  disabled: boolean,
  onChange: (patch: HomeOverlayPatch) => void,
): TemplateResult {
  return html`<main class="screen" aria-labelledby="appearance-title">
    ${pages[family](appearanceParts(settings, disabled, onChange), disabled)}
  </main>`;
}
