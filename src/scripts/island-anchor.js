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
}

export function anchor(surface, region, size, areas, panel) {
  // The frame can still be animating from its previous area.
  const frames = Array.from(document.querySelectorAll(".capture-frame"), (frame) =>
    areas.region(Number(frame.dataset.area)),
  ).filter(Boolean);
  const plates = Array.from(document.querySelectorAll(".subtitle-container.visible"));
  const { left, top, maxHeight } = window.OverlayGeometry.resolveIslandPlacement(
    region,
    { width: innerWidth, height: innerHeight },
    size,
    frames,
    plates.map((plate) => plate.getBoundingClientRect()),
    plates.map((plate) => plate.querySelector(".plate-card").getBoundingClientRect()),
  );
  if (maxHeight && panel) {
    panel.style.maxHeight = `${maxHeight}px`;
    size.height = panel.offsetHeight;
  }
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
}
