import { islandTiming, prefersReducedMotion, springCurve } from "../scripts/island-motion";

// Top-layer popovers use viewport coordinates, even inside the island's clipped face.
// Like a macOS pop-up menu, the panel is centred on its button and grows both ways,
// so it can use the room above and below; it is only pushed off-centre at an edge.
export function placePanel(panel: HTMLElement, button: HTMLElement): void {
  const anchor = button.getBoundingClientRect();
  // Leave room for the spring's overshoot at the window edge.
  const inset = 16;
  const gap = 4;
  // Keep the window's own controls usable: never cover the title bar or the main navigation.
  const ceiling = Math.max(inset, edge(".titlebar", "bottom") + gap);
  const floor = Math.max(ceiling, Math.min(innerHeight - inset, edge(".app-nav", "top") - gap));
  const width = Math.min(innerWidth - 2 * inset, Math.max(anchor.width, 264));
  const left = Math.max(inset, Math.min(anchor.left, innerWidth - inset - width));
  const limit = Math.min(420, floor - ceiling);
  Object.assign(panel.style, {
    width: `${width}px`,
    left: `${left}px`,
    top: `${ceiling}px`,
    bottom: "auto",
    height: "",
    maxHeight: `${limit}px`,
  });
  // Searching shortens the list. Keep the size the panel opened at, so the search
  // field stays where it is and the panel stays over its button while the user types.
  const opened = Number(panel.dataset.openedHeight) || 0;
  const height = Math.min(limit, Math.max(panel.getBoundingClientRect().height, opened));
  panel.dataset.openedHeight = String(height);
  panel.style.height = `${height}px`;
  const centre = anchor.top + anchor.height / 2;
  panel.style.top = `${Math.max(ceiling, Math.min(centre - height / 2, floor - height))}px`;
}

function edge(selector: string, side: "top" | "bottom"): number {
  const rect = document.querySelector(selector)?.getBoundingClientRect();
  if (rect?.height) return rect[side];
  return side === "bottom" ? 0 : innerHeight;
}

// A pop rather than a stretch: the panel scales up from its button's centre,
// overshoots slightly and settles, like a macOS or iOS popover.
const pop = springCurve(420, 22);

export function morphPanel(panel: HTMLElement, button: HTMLElement, closing: boolean) {
  if (!islandTiming(prefersReducedMotion(), closing).duration) return;
  const from = button.getBoundingClientRect();
  const to = panel.getBoundingClientRect();
  // Grow out of the button's centre, wherever the panel had to sit.
  const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), max);
  const x = clamp(from.left + from.width / 2 - to.left, to.width);
  const y = clamp(from.top + from.height / 2 - to.top, to.height);
  panel.style.transformOrigin = `${x}px ${y}px`;
  if (closing) {
    return panel.animate(
      [
        { transform: "none", opacity: 1 },
        { transform: "scale(0.86)", opacity: 0 },
      ],
      { duration: 140, easing: "cubic-bezier(.4,0,1,1)" },
    );
  }
  return panel.animate(
    [
      { transform: "scale(0.6)", opacity: 0 },
      { opacity: 1, offset: 0.18 },
      { transform: "none", opacity: 1 },
    ],
    pop,
  );
}
