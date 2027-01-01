import { render, svg } from "lit";
import type { InlineIconName } from "./contracts";
import { minimalGlyphs } from "./icons-minimal";
import { sketchGlyphs } from "./icons-sketch";

const svgNamespace = "http://www.w3.org/2000/svg";

/** Keep an inline window's original Classic drawing and add the existing theme drawings. */
export function decorateInlineIcon(element: SVGSVGElement, name: InlineIconName): void {
  if (element.querySelector(".glyph-classic")) return;
  element.setAttribute("data-themed-inline", "");
  const classic = document.createElementNS(svgNamespace, "g");
  classic.classList.add("glyph-classic");
  classic.append(...element.childNodes);
  element.append(classic);
  const variants = document.createElementNS(svgNamespace, "g");
  // A few old inline surfaces use smaller viewBoxes. Keep Classic's geometry intact.
  const scale = element.viewBox.baseVal.width / 24;
  if (scale !== 1) variants.setAttribute("transform", `scale(${scale})`);
  element.append(variants);
  render(
    svg`<g class="glyph-minimal">${minimalGlyphs[name]}</g>
      <g class="glyph-sketch" fill="currentColor" stroke="none">${sketchGlyphs[name]}</g>`,
    variants,
  );
}

export function decorateWindowIcons(): void {
  for (const element of document.querySelectorAll<SVGSVGElement>("svg[data-icon]")) {
    decorateInlineIcon(element, element.dataset.icon as InlineIconName);
  }
}
