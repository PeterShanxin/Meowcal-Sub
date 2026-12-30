/* While the island changes width with the same row of controls on it, the row keeps to both ends:
   the languages to the left, the tools to the right, and the notice or latency in the middle is
   covered and uncovered. Nothing at an end is cut off, and nothing jumps ahead of the edge. */

const rows = new Set(["started", "controls", "waiting", "finding", "noAreas"]);

export function sharesRow(previous: string, kind: string): boolean {
  return rows.has(previous) && rows.has(kind);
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
