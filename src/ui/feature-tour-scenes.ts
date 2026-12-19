import { html, type TemplateResult } from "lit";
import type { TourScene } from "./feature-tour-steps";
import "../styles/feature-tour-scenes.css";
import "../styles/feature-tour-areas.css";

const subtitle = (place: string) => html`<i class="tour-sub ${place}"></i>`;
const frame = (place: string) => html`<i class="tour-frame ${place}"></i>`;
const plate = (place: string) => html`<i class="tour-plate ${place}"><b></b><b></b></i>`;
const island = html`<i class="tour-island"><b></b><b></b><b class="add"></b></i>`;
const cursor = html`<i class="tour-cursor"></i>`;

const scenes: Record<TourScene, TemplateResult> = {
  find: html`${subtitle("low")}${frame("low")}${plate("low")}`,
  leave: html`${subtitle("high")}${frame("high")}<i class="tour-remove"></i
    >${subtitle("low")}${frame("low")}${plate("low")}`,
  switch: html`<i class="tour-switch"><b></b></i>`,
  add: html`${island}${subtitle("high")}${frame("high")}${plate("high")}${subtitle("low")}${frame(
    "low",
  )}${plate("low")}${cursor}`,
  merge: html`${subtitle("high")}${frame("high")}${plate("high")}${subtitle("low")}${frame(
    "low",
  )}${plate("low")}${cursor}`,
  own: html`${subtitle("low")}${frame("low")}${plate("low")}${cursor}`,
  edit: html`${island}${subtitle("low")}${frame("low")}${plate("low")}<i class="tour-remove"></i
    >${cursor}`,
};

/**
 * A small looping picture of a screen for one tour step. It is drawn, not
 * recorded, so it follows the theme and needs no words.
 */
export function tourScene(scene: TourScene): TemplateResult {
  return html`<div class="tour-scene scene-${scene}" aria-hidden="true">${scenes[scene]}</div>`;
}
