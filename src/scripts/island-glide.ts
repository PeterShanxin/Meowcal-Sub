/* While the island changes width with the same row of controls on it, the row keeps to both ends:
   the languages to the left, the tools to the right, and the notice or latency in the middle is
   covered and uncovered. Nothing at an end is cut off, and nothing jumps ahead of the edge. */

const rows = new Set(["started", "controls", "waiting", "finding", "noAreas"]);

/** Both faces hold the languages, so one becomes the other without fading. */
export function keepsPair(previous: string, kind: string): boolean {
  return [previous, kind].every((face) => rows.has(face) || face === "slow");
}

/** Both faces are the same single row; the notice of a slow computer may take two. */
export function sharesRow(previous: string, kind: string): boolean {
  return rows.has(previous) && rows.has(kind);
}

/**
 * Holds the face at the width it is going to have, while its row follows the island's edge.
 * A width of 0 lets go. The face itself keeps still, so only the island is laid out anew.
 */
export function glide(face: HTMLElement, width: number): void {
  face.classList.toggle("gliding", width > 0);
  if (width) face.style.setProperty("--glide-width", `${width}px`);
}

/** The face's own size, whatever width a glide or a changing language name gives it just now. */
export function restingSize(face: HTMLElement): { width: number; height: number } {
  const gliding = face.classList.contains("gliding");
  face.classList.remove("gliding");
  face.classList.add("resting");
  const size = { width: face.offsetWidth, height: face.offsetHeight };
  face.classList.remove("resting");
  face.classList.toggle("gliding", gliding);
  return size;
}

/**
 * Renders after an element has changed size by itself, as when a language name changes. A glide
 * holds the face at one width meanwhile, so the languages are watched too. Rendering waits for the
 * next frame because it can change those sizes again.
 */
export function followSize(elements: Element[], render: () => void): void {
  const observer = new ResizeObserver(() => requestAnimationFrame(render));
  for (const element of elements) observer.observe(element);
}
