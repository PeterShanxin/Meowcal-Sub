import { svg, type SVGTemplateResult } from "lit";
import type { IconName } from "./contracts";

// Minimal: a 1.5 line on the 24px grid, with square corners and cut ends.
export const minimalGlyphs: Partial<Record<IconName, SVGTemplateResult>> = {
  home: svg`<path d="M2.8 11.3L12 3.75l9.2 7.55M5.25 9.5v10.25h13.5V9.5M9.75 19.75v-5.5h4.5v5.5"/>`,
  subtitles: svg`<path d="M2.75 4.75h18.5v14.5H2.75zM6.5 11.75h4M13 11.75h4.5M6.5 15.25h7.5"/>`,
  gear: svg`<path d="M10.5 2.52L13.5 2.52L13.68 5L15.76 5.86L17.64 4.23L19.77 6.36L18.14 8.24L19 10.32L21.48 10.5L21.48 13.5L19 13.68L18.14 15.76L19.77 17.64L17.64 19.77L15.76 18.14L13.68 19L13.5 21.48L10.5 21.48L10.32 19L8.24 18.14L6.36 19.77L4.23 17.64L5.86 15.76L5 13.68L2.52 13.5L2.52 10.5L5 10.32L5.86 8.24L4.23 6.36L6.36 4.23L8.24 5.86L10.32 5z"/><circle cx="12" cy="12" r="2.8"/>`,
  feedback: svg`<path d="M2.75 4.25h18.5v13.5H11l-4.25 3.5v-3.5h-4zM6.75 9h10.5M6.75 13h6"/>`,
  close: svg`<path d="M5.5 5.5l13 13M18.5 5.5l-13 13"/>`,
  area: svg`<path d="M2.75 10V5.75H7M10 5.75h4M17 5.75h4.25V10M21.25 14v4.25H17M14 18.25h-4M7 18.25H2.75V14"/>`,
  history: svg`<path d="M3.4 12.8A8.65 8.65 0 1 0 5.8 6L3.75 8.1M3.75 3.5v4.75H8.5M12 7.5v5l3.7 2.15"/>`,
  swap: svg`<path d="M3.5 8h16.2M14.5 2.75L19.75 8l-5.25 5.25"/><path class="swap-return" opacity=".55" d="M19 17H6.7M10 13.5L6.5 17l3.5 3.5"/>`,
  "chevron-down": svg`<path d="M5.5 9l6.5 6.5L18.5 9"/>`,
  "chevron-right": svg`<path d="M9 5.5l6.5 6.5L9 18.5"/>`,
  clock: svg`<circle cx="12" cy="12" r="9"/><path d="M12 6.75v5.5l3.7 2.15"/>`,
  info: svg`<circle cx="12" cy="12" r="9"/><path d="M12 11v5.75M12 7v1.75"/>`,
  paperclip: svg`<path d="M20 10.7l-8.6 8.6a4.95 4.95 0 0 1-7-7l8.7-8.7a3.3 3.3 0 0 1 4.7 4.7l-8.6 8.6a1.65 1.65 0 0 1-2.35-2.35L14.5 7"/>`,
  bold: svg`<path d="M7 4.75h6.2a3.55 3.55 0 0 1 0 7.1H7zM7 11.85h7a3.7 3.7 0 0 1 0 7.4H7z" stroke-width="2"/>`,
  code: svg`<path d="M8.25 6.5L2.75 12l5.5 5.5M15.75 6.5l5.5 5.5-5.5 5.5"/>`,
  "list-bulleted": svg`<path d="M3.5 6h2M3.5 12h2M3.5 18h2M9 6h11.5M9 12h11.5M9 18h11.5"/>`,
};
