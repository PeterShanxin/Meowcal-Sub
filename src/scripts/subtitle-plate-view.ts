import { decorateInlineIcon } from "../ui/inline-icons";
// The elements of one subtitle plate.
import type { CaptureRegion } from "../ui/contracts";
import type { Point } from "./subtitle-pin";

export type PlateView = {
  /** The plate's place: as wide as its area, and never in the way of a click. */
  root: HTMLElement;
  /** The visible plate, as wide as its text. Only it takes the pointer. */
  card: HTMLElement;
  lines: HTMLElement;
  placeholder: HTMLElement;
  tools: HTMLElement;
  reset: HTMLButtonElement;
  split: HTMLButtonElement;
  merge: HTMLButtonElement;
};

const ICONS = {
  reset: '<path d="M4 10a8 8 0 1 1 1 8M4 4v6h6"/>',
  // One plate coming apart into two, and two coming together.
  split:
    '<rect x="3" y="4" width="18" height="6" rx="2"/><rect x="3" y="14" width="18" height="6" rx="2"/>',
  merge: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 12h10"/>',
};

function tool(name: keyof typeof ICONS) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `plate-tool plate-${name}`;
  button.hidden = true;
  button.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  decorateInlineIcon(button.querySelector("svg")!, `${name}-plate`);
  return button;
}

export function buildPlate(host: HTMLElement, id: number): PlateView {
  const root = document.createElement("div");
  root.className = "subtitle-container hidden";
  root.setAttribute("role", "group");
  root.dataset.plate = String(id);
  // A session's plates share one look, set on the host.
  const lines = document.createElement("div");
  lines.className = "plate-lines";
  const placeholder = document.createElement("span");
  placeholder.className = "plate-placeholder";
  placeholder.hidden = true;
  const tools = document.createElement("div");
  tools.className = "plate-tools";
  const merge = tool("merge");
  const split = tool("split");
  const reset = tool("reset");
  tools.append(merge, split, reset);
  const card = document.createElement("div");
  card.className = "plate-card";
  card.append(lines, placeholder, tools);
  root.append(card);
  host.append(root);
  return { root, card, lines, placeholder, tools, reset, split, merge };
}

const TIP_STATE_KEY = "meowcal.resetTip";

/** How often the reset tip was shown in this app run. */
export function loadTipState(): { tipsShown: number; doubleClickUsed: boolean } {
  const fresh = { tipsShown: 0, doubleClickUsed: false };
  try {
    const saved = JSON.parse(sessionStorage.getItem(TIP_STATE_KEY) ?? "null");
    return Number.isInteger(saved?.tipsShown) && typeof saved?.doubleClickUsed === "boolean"
      ? { tipsShown: saved.tipsShown, doubleClickUsed: saved.doubleClickUsed }
      : fresh;
  } catch {
    return fresh;
  }
}

export function saveTipState(state: { tipsShown: number; doubleClickUsed: boolean }) {
  sessionStorage.setItem(TIP_STATE_KEY, JSON.stringify(state));
}

export const KEY_STEPS: Record<string, Point> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

export const asRect = (rect: DOMRect): CaptureRegion => ({
  x: rect.left,
  y: rect.top,
  width: rect.width,
  height: rect.height,
});

export const inside = (rect: CaptureRegion, point: Point) =>
  point.x >= rect.x &&
  point.x <= rect.x + rect.width &&
  point.y >= rect.y &&
  point.y <= rect.y + rect.height;

/** Whether a shown plate takes the pointer here: its card, and the row of
 * buttons above it while they show. The rest of the plate's place is clear. */
export function plateTakes(view: PlateView, point: Point) {
  const on = (el: HTMLElement) => inside(asRect(el.getBoundingClientRect()), point);
  const toolsOut = view.card.matches(":hover") || view.tools.matches(":focus-within");
  return view.root.classList.contains("visible") && (on(view.card) || (toolsOut && on(view.tools)));
}
