import { islandTiming, prefersReducedMotion } from "../scripts/island-motion";

// Top-layer popovers use viewport coordinates, even inside the island's clipped face.
// Like a macOS pop-up menu, the panel is centred on its button and grows both ways,
// so it can use the room above and below; it is only pushed off-centre at an edge.
export function placePanel(panel: HTMLElement, button: HTMLElement): void {
  const anchor = button.getBoundingClientRect();
  // Keep clear of the window edge.
  const inset = 16;
  const gap = 4;
  // Keep the window's own controls usable: never cover the title bar or the main navigation.
  const ceiling = Math.max(inset, edge(".titlebar", "bottom") + gap);
  const floor = Math.max(ceiling, Math.min(innerHeight - inset, edge(".app-nav", "top") - gap));
  // On the island the list hangs from the island's edge, on the side with more room.
  const island = button.closest("#translation-island")?.getBoundingClientRect();
  const below = island ? floor - island.bottom : 0;
  const above = island ? island.top - ceiling : 0;
  const extendsDown = below >= above;
  const width = Math.min(innerWidth - 2 * inset, Math.max(anchor.width, 264));
  const left = Math.max(inset, Math.min(anchor.left, innerWidth - inset - width));
  const limit = Math.min(420, island ? Math.max(below, above) : floor - ceiling);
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
  panel.style.top = `${
    island
      ? extendsDown
        ? island.bottom - 2
        : island.top - height + 2
      : Math.max(ceiling, Math.min(centre - height / 2, floor - height))
  }px`;
}

function edge(selector: string, side: "top" | "bottom"): number {
  const rect = document.querySelector(selector)?.getBoundingClientRect();
  if (rect?.height) return rect[side];
  return side === "bottom" ? 0 : innerHeight;
}

// A short fade with a small scale from the button's centre, like a native popover.
// Only transform and opacity change, so the compositor can run it, and nothing
// overshoots: a slow first frame can never show the panel larger than its final size.
const open = { duration: 190, easing: "cubic-bezier(.2,.8,.2,1)" };
const close = { duration: 140, easing: "cubic-bezier(.4,0,1,1)" };

export function morphPanel(panel: HTMLElement, button: HTMLElement, closing: boolean) {
  if (!islandTiming(prefersReducedMotion(), closing).duration) return;
  const from = button.getBoundingClientRect();
  const to = panel.getBoundingClientRect();
  // Grow out of the button's centre, wherever the panel had to sit.
  const clamp = (value: number, max: number) => Math.min(Math.max(value, 0), max);
  const x = clamp(from.left + from.width / 2 - to.left, to.width);
  const y = clamp(from.top + from.height / 2 - to.top, to.height);
  panel.style.transformOrigin = `${x}px ${y}px`;
  const rest = { transform: "none", opacity: 1 };
  const away = {
    transform: button.closest("#translation-island")
      ? "scaleY(.08)"
      : `scale(${closing ? 0.97 : 0.95})`,
    opacity: 0,
  };
  panel.style.willChange = "transform, opacity";
  const motion = panel.animate(closing ? [rest, away] : [away, rest], closing ? close : open);
  const settle = () => (panel.style.willChange = "");
  motion.addEventListener("finish", settle);
  motion.addEventListener("cancel", settle);
  return motion;
}
