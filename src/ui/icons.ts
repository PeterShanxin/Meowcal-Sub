import { html, svg, type SVGTemplateResult, type TemplateResult } from "lit";
import type { IconName } from "./contracts";
import { minimalGlyphs } from "./icons-minimal";
import { sketchGlyphs } from "./icons-sketch";

// One stroke family for the whole interface: 24px grid, 1.8 stroke, round caps.
// Inline so icons inherit `currentColor` and stay crisp at every DPI.
const glyphs: Record<IconName, SVGTemplateResult> = {
  heading: svg`<path d="M5 5v14M19 5v14M5 12h14" />`,
  bold: svg`<path d="M7 5h6a3.5 3.5 0 0 1 0 7H7zm0 7h7a3.5 3.5 0 0 1 0 7H7z" />`,
  italic: svg`<path d="M11 5h8M5 19h8M15 5 9 19" />`,
  quote: svg`<path d="M5 5v14M10 8h10M10 12h7M10 16h9" />`,
  code: svg`<path d="m8 7-5 5 5 5m8-10 5 5-5 5" />`,
  link: svg`<path d="M10 13.5l4-4M8 10l-3 3a4 4 0 0 0 6 6l3-3m-4-8 3-3a4 4 0 0 1 6 6l-3 3" />`,
  "list-bulleted": svg`<path d="M4 6h1M4 12h1M4 18h1M9 6h11M9 12h11M9 18h11" />`,
  "list-numbered": svg`<path d="m3 5 2-1v6m-2 0h4m-4 5c0-3 5-3 5 0 0 1-1 2-5 5h5m3-13h9m-9 10h9" />`,
  "list-task": svg`<path d="m3 6 2 2 4-5M12 6h9M3.5 14h5v5h-5zM12 16.5h9" />`,
  "arrow-right": svg`<path d="M4.5 12h15M13.5 6l6 6-6 6" />`,
  "chevron-right": svg`<path d="M9.5 6l6 6-6 6" />`,
  "chevron-down": svg`<path d="M6 9.5l6 6 6-6" />`,
  "chevron-up": svg`<path d="M6 14.5l6-6 6 6" />`,
  swap: svg`<path d="M4 8h16m-5-5 5 5-5 5" /><path class="swap-return" opacity=".55" stroke-width="1.45" d="M19 17H7m3-3-3 3 3 3" />`,
  area: svg`<rect x="3.5" y="6.5" width="17" height="11" rx="1.5" stroke-dasharray="3 2.4" />`,
  feedback: svg`<path d="M5 4.5h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-8l-5.5 3v-3H5a2 2 0 0 1-2-2v-9a2 2 0 0 1 2-2Z"/><path d="M7.5 9h9M7.5 13h5"/>`,
  play: svg`<path d="M8 5.2v13.6L19 12z" fill="currentColor" stroke="none" />`,
  stop: svg`<rect x="6.5" y="6.5" width="11" height="11" rx="1.6" fill="currentColor" stroke="none" />`,
  home: svg`<path d="M4 11l8-6.5 8 6.5M6 9.8v9.7h12V9.8M10 19.5v-5h4v5" />`,
  subtitles: svg`<rect x="3" y="5" width="18" height="14" rx="2.5" /><path d="M7 12.5h3.5M13 12.5h4M7 15.5h7" />`,
  gear: svg`<circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />`,
  wrench: svg`<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />`,
  download: svg`<path d="M12 4v11M7 10l5 5 5-5M5 20h14" />`,
  check: svg`<path d="M5 12.5l4.5 4.5L19 7.5" />`,
  "check-circle": svg`<circle cx="12" cy="12" r="9" /><path d="M8 12.3l2.7 2.7L16 9.6" />`,
  alert: svg`<circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.5M12 16.4v.1" />`,
  ring: svg`<circle cx="12" cy="12" r="8.5" />`,
  spinner: svg`<path d="M12 3.5a8.5 8.5 0 1 0 8.5 8.5" />`,
  shield: svg`<path d="M12 3l7 3v5.5c0 4.5-3 8-7 9.5-4-1.5-7-5-7-9.5V6z" /><path d="M9 12l2 2 4-4" />`,
  image: svg`<rect x="3.5" y="5" width="17" height="14" rx="2.5" /><circle cx="9" cy="10" r="1.5" /><path d="m4 17 5-4.5 3.5 3L15 13l5 4.5" />`,
  lock: svg`<rect x="5" y="10.5" width="14" height="9.5" rx="2.5" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />`,
  paperclip: svg`<path d="m20 11-8.5 8.5a5 5 0 0 1-7-7L13 4a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4L14 7.5" />`,
  clock: svg`<circle cx="12" cy="12" r="9" /><path d="M12 7v5l3.2 2" />`,
  info: svg`<circle cx="12" cy="12" r="9" /><path d="M12 11v5.5M12 7.8v.1" />`,
  text: svg`<path d="M3.5 18L8 6h1l4.5 12M5.2 14h6.6M16.5 18v-5.8M16.5 12.8c.6-1 1.5-1.5 2.6-1.5 1.3 0 2.4 1 2.4 2.6V18" />`,
  copy: svg`<rect x="8.5" y="8.5" width="11" height="11" rx="2" /><path d="M15.5 8.5v-2a2 2 0 0 0-2-2h-7a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h2" />`,
  history: svg`<path d="M4 12a8.5 8.5 0 1 0 2.6-6.1L4 8.3M4 3.8v4.5h4.5M12.5 7.8v4.6l3.2 1.9" />`,
  redo: svg`<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3M4.5 4v4.5H9" />`,
  close: svg`<path d="M6 6l12 12M18 6L6 18" />`,
  update: svg`<circle cx="12" cy="12" r="9" /><path d="M12 16.5v-9M8 11l4-4 4 4" />`,
};

export function icon(name: IconName, className = ""): TemplateResult {
  return html`<svg
    class=${className ? `icon ${className}` : "icon"}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.8"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <g class="glyph-classic">${glyphs[name]}</g>
    <g class="glyph-minimal">${minimalGlyphs[name] ?? glyphs[name]}</g>
    ${
      sketchGlyphs[name]
        ? svg`<g class="glyph-sketch" fill="currentColor" stroke="none">${sketchGlyphs[name]}</g>`
        : svg`<g class="glyph-sketch">${glyphs[name]}</g>`
    }
  </svg>`;
}

/** Layered subtitle cards, shared with the application icon. */
export function brandLogo(): TemplateResult {
  return html`<svg
    class="logo"
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
    focusable="false"
  >
    <rect
      x="7.5"
      y="8"
      width="14.5"
      height="11"
      rx="2.5"
      fill="#b5a4e5"
      opacity=".8"
      style="fill: var(--brand-logo-back, #b5a4e5); opacity: var(--brand-logo-opacity, .8); rx: var(--brand-logo-radius, 2.5px)"
    />
    <rect
      x="2"
      y="4.5"
      width="16"
      height="11.5"
      rx="2.5"
      style="fill: var(--logo-card, #191b21); stroke: var(--brand-logo-ink, currentColor); rx: var(--brand-logo-radius, 2.5px)"
      stroke="currentColor"
      stroke-width="1.6"
    />
    <path
      d="M5.5 8.5h9M5.5 12h6"
      stroke="currentColor"
      stroke-width="1.6"
      stroke-linecap="round"
      style="stroke: var(--brand-logo-ink, currentColor); stroke-linecap: var(--brand-logo-linecap, round); d: var(--brand-logo-path, path('M5.5 8.5h9M5.5 12h6'))"
    />
  </svg>`;
}
