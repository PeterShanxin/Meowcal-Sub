// With no subtitle area yet the island sits at the top centre of the screen,
// where it is out of the way of the subtitles it is looking for.
export function anchorTop(surface, size) {
  const left = Math.round((innerWidth - size.width) / 2);
  Object.assign(surface.style, {
    left: "auto",
    right: `${innerWidth - left - size.width}px`,
    top: "auto",
    bottom: `${innerHeight - 20 - size.height}px`,
    maxWidth: `${left + size.width}px`,
    maxHeight: `${20 + size.height}px`,
  });
  return true;
}

// Places the island beside a subtitle area, clear of the subtitle plates and
// of the other areas: an island drawn over an area would be read as its subtitle.
export function anchor(surface, region, size) {
  const viewport = { width: innerWidth, height: innerHeight };
  const place = (bounds) => window.OverlayGeometry.resolveToolbarPlacement(bounds, viewport, size);
  let position = place(region);
  let bounds = region;
  for (const taken of document.querySelectorAll(".subtitle-container.visible, .capture-frame")) {
    if (!position) break;
    const rect = taken.getBoundingClientRect();
    if (
      position.left < rect.right &&
      position.left + size.width > rect.left &&
      position.top < rect.bottom &&
      position.top + size.height > rect.top
    ) {
      const x = Math.min(rect.x, bounds.x),
        y = Math.min(rect.y, bounds.y);
      bounds = {
        x,
        y,
        width: Math.max(rect.right, bounds.x + bounds.width) - x,
        height: Math.max(rect.bottom, bounds.y + bounds.height) - y,
      };
      position = place(bounds) ?? position;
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
