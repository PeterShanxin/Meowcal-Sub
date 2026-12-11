import { islandTiming, prefersReducedMotion } from "../scripts/island-motion";

// Top-layer popovers use viewport coordinates, even inside the island's clipped face.
export function placePanel(panel: HTMLElement, button: HTMLElement): void {
  const anchor = button.getBoundingClientRect();
  // Leave room for the island spring's overshoot at the window edge.
  const inset = 16;
  const gap = 4;
  // Keep the window's own controls usable: never cover the title bar or the main navigation.
  const ceiling = Math.max(inset, edge(".titlebar", "bottom") + gap);
  const floor = Math.min(innerHeight - inset, edge(".app-nav", "top") - gap);
  const above = Math.max(0, anchor.top - gap - ceiling);
  const below = Math.max(0, floor - anchor.bottom - gap);
  const up = above > below;
  const width = Math.min(innerWidth - 2 * inset, Math.max(anchor.width, 264));
  const left = Math.max(inset, Math.min(anchor.left, innerWidth - inset - width));
  Object.assign(panel.style, {
    width: `${width}px`,
    left: `${left}px`,
    top: up ? "auto" : `${anchor.bottom + gap}px`,
    bottom: up ? `${innerHeight - anchor.top + gap}px` : "auto",
    maxHeight: `${Math.min(350, Math.max(above, below))}px`,
  });
}

function edge(selector: string, side: "top" | "bottom"): number {
  const rect = document.querySelector(selector)?.getBoundingClientRect();
  if (rect?.height) return rect[side];
  return side === "bottom" ? 0 : innerHeight;
}

export function morphPanel(panel: HTMLElement, button: HTMLElement, closing: boolean) {
  const timing = islandTiming(prefersReducedMotion(), closing);
  if (!timing.duration) return;
  const from = button.getBoundingClientRect();
  const to = panel.getBoundingClientRect();
  const buttonFrame = {
    transform: `translate(${from.x - to.x}px, ${from.y - to.y}px) scale(${from.width / to.width}, ${from.height / to.height})`,
    opacity: 0.3,
  };
  const rest = { transform: "none", opacity: 1 };
  return panel.animate(closing ? [rest, buttonFrame] : [buttonFrame, rest], timing);
}
