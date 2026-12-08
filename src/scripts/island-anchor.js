// Places the island beside the capture region, clear of the subtitle plate.
export function anchor(surface, region, size) {
  const viewport = { width: innerWidth, height: innerHeight };
  const place = (bounds) => window.OverlayGeometry.resolveToolbarPlacement(bounds, viewport, size);
  let position = place(region);
  const plate = document.getElementById("subtitle-container");
  if (position && plate.classList.contains("visible")) {
    const rect = plate.getBoundingClientRect();
    if (
      position.left < rect.right &&
      position.left + size.width > rect.left &&
      position.top < rect.bottom &&
      position.top + size.height > rect.top
    ) {
      const x = Math.min(rect.x, region.x),
        y = Math.min(rect.y, region.y);
      position =
        place({
          x,
          y,
          width: Math.max(rect.right, region.x + region.width) - x,
          height: Math.max(rect.bottom, region.y + region.height) - y,
        }) ?? position;
    }
  }
  if (!position) return false;
  const { left, top } = position;
  // Grow away from the capture on side and below-frame fallbacks, including spring overshoot.
  const growRight = left >= region.x + region.width;
  const growDown = top >= region.y + region.height;
  Object.assign(surface.style, {
    left: growRight ? `${left}px` : "auto",
    right: growRight ? "auto" : `${innerWidth - left - size.width}px`,
    top: growDown ? `${top}px` : "auto",
    bottom: growDown ? "auto" : `${innerHeight - top - size.height}px`,
    maxWidth: `${growRight ? innerWidth - left : left + size.width}px`,
    maxHeight: `${growDown ? innerHeight - top : top + size.height}px`,
  });
  return true;
}
