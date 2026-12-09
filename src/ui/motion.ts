import { islandTiming, prefersReducedMotion } from "../scripts/island-motion";

/** Opens a modal so it grows out of the control that asked for it. */
export function showModalFrom(dialog: HTMLDialogElement, origin: Element | null): void {
  dialog.showModal();
  if (!origin?.isConnected) {
    dialog.style.transformOrigin = "";
    return;
  }
  const from = origin.getBoundingClientRect();
  const box = dialog.getBoundingClientRect();
  const x = from.left + from.width / 2 - box.left;
  const y = from.top + from.height / 2 - box.top;
  dialog.style.transformOrigin = `${x}px ${y}px`;
}

const widths = new WeakMap<Element, number>();
// The animation itself resizes the element; those frames are not label changes.
const morphing = new WeakSet<Element>();
const resizes = new ResizeObserver((entries) => {
  for (const { target } of entries) {
    const element = target as HTMLElement;
    if (morphing.has(element)) continue;
    const before = widths.get(element);
    const after = element.offsetWidth;
    widths.set(element, after);
    if (before === undefined || before === after) continue;
    const motion = islandTiming(prefersReducedMotion(), after < before);
    if (!motion.duration) continue;
    morphing.add(element);
    const settle = () => {
      morphing.delete(element);
      widths.set(element, element.offsetWidth);
    };
    const animation = element.animate([{ width: `${before}px` }, { width: `${after}px` }], motion);
    animation.onfinish = animation.oncancel = settle;
  }
});

/**
 * Lets a control change width with the island's spring when its label changes,
 * e.g. Test → Testing… → ✓ 312 ms. Use as a Lit `ref` callback.
 */
export function morphWidth(element: Element | undefined): void {
  if (!element) return;
  resizes.observe(element);
  // Labels animate only when they change, not when the control first appears.
  requestAnimationFrame(() => element.setAttribute("data-morph-ready", ""));
}
