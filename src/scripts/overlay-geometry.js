/* global module */

// Pure geometry for the overlay window.
//
// The overlay adapter owns the DOM, Tauri IPC, and timers. This module owns the
// arithmetic behind what the viewer actually sees - how thick the capture frame
// border is at fractional DPI, and where the subtitle plate and toolbar land
// relative to the capture region - so those decisions can be characterized without a WebView, a monitor, or a scale
// factor supplied by Windows.
//
// Shared capture-region move/resize rules live in `region-geometry.js`, which
// the selector uses too.
(function exposeOverlayGeometry(root) {
  // The frame border is drawn in CSS pixels but should land on whole device
  // pixels, or a 125% display renders a blurred, uneven ring. Rounding to
  // physical pixels first and dividing back is what keeps the edge crisp.
  function frameScaleTokens(scaleFactor) {
    const sf = typeof scaleFactor === "number" && scaleFactor > 0 ? scaleFactor : 1;
    const borderPx = Math.max(1, Math.round(2 * sf));
    const radiusPx = Math.max(0, Math.round(8 * sf));

    return { borderCss: borderPx / sf, radiusCss: radiusPx / sf };
  }

  // A hidden plate cannot be measured, so fall back to the height its font size
  // implies. The constants match the plate's padding and hint row.
  function subtitleHeightEstimate(measuredHeight, fontSize) {
    return measuredHeight > 0 ? measuredHeight : Math.round(fontSize * 1.4 + 54);
  }

  // Prefer below, then above. subtitle-pin checks the suggested rectangle
  // against the viewport and capture policy before rendering it.
  function resolveSubtitlePlacement(
    region,
    viewportHeight,
    measuredHeight,
    fontSize,
    padding = 10,
  ) {
    const height = subtitleHeightEstimate(measuredHeight, fontSize);
    const below = region.y + region.height + padding;
    const spaceBelow = viewportHeight - below;
    const spaceAbove = region.y - padding;

    let top = below;
    if (spaceBelow < height && spaceAbove >= height) {
      top = region.y - padding - height;
    }

    return { left: region.x, top, width: region.width, height };
  }

  function resolveToolbarPlacement(region, viewport, size) {
    const clamp = (value, maximum) => Math.round(Math.max(8, Math.min(value, maximum - 8)));
    const left = clamp(region.x + region.width - size.width - 22, viewport.width - size.width);
    const top = clamp(region.y + 14, viewport.height - size.height);
    // Held off the screen's left edge, a wide island would lie over the frame's
    // remove button, so it moves up past it.
    const above = { left, top: Math.round(region.y - size.height - 10) };
    const covers = left + size.width > region.x + region.width - 22;
    const candidates = [
      covers ? { left, top: above.top - 24 } : above,
      { left: Math.round(region.x + region.width + 14), top },
      { left: Math.round(region.x - size.width - 14), top },
      { left, top: Math.round(region.y + region.height + 14) },
      above,
    ];
    // Clamping the separating edge can put the controls back into the GDI
    // capture. Leave the inside fallback to the caller that knows about plates.
    return (
      candidates.find(
        (position) =>
          position.left >= 8 &&
          position.top >= 8 &&
          position.left + size.width <= viewport.width - 8 &&
          position.top + size.height <= viewport.height - 8 &&
          (position.left >= region.x + region.width ||
            position.left + size.width <= region.x ||
            position.top >= region.y + region.height ||
            position.top + size.height <= region.y),
      ) ?? null
    );
  }

  function resolveIslandPlacement(region, viewport, size, frames, plates, cards = plates) {
    const { width, height } = size;
    const right = (r) => r.x + r.width;
    const bottom = (r) => r.y + r.height;
    const overlaps = ({ left, top }, r) =>
      left < right(r) && left + width > r.x && top < bottom(r) && top + height > r.y;
    const obstacles = [region, ...frames, ...plates];
    const clear = (point, rects) => !rects.some((r) => overlaps(point, r));

    // Preserve the original anchor, including its detour around a nearby plate.
    let bounds = region;
    let position = resolveToolbarPlacement(bounds, viewport, size);
    for (const rect of obstacles) {
      if (!position) break;
      if (!overlaps(position, rect)) continue;
      const x = Math.min(bounds.x, rect.x),
        y = Math.min(bounds.y, rect.y);
      bounds = {
        x,
        y,
        width: Math.max(right(bounds), right(rect)) - x,
        height: Math.max(bottom(bounds), bottom(rect)) - y,
      };
      position = resolveToolbarPlacement(bounds, viewport, size);
    }
    if (position && clear(position, obstacles)) return position;

    // A free rectangle can slide until it meets a screen or obstacle edge.
    // Check those gaps before allowing the island inside a capture area.
    const maxLeft = viewport.width - width;
    const maxTop = viewport.height - height;
    // Leave the frame's remove button clear when it moves inside the top edge.
    const corner = {
      left: Math.max(8, Math.min(Math.round(right(region)) - width - 36, maxLeft - 8)),
      top: Math.max(8, Math.min(Math.round(region.y) + 14, maxTop - 8)),
    };
    function gap(rects) {
      const xs = [corner.left, region.x + 14, maxLeft, 0];
      const ys = [corner.top, bottom(region) - height - 14, 0, maxTop];
      for (const r of rects) {
        xs.push(Math.ceil(right(r)), Math.floor(r.x - width));
        ys.push(Math.ceil(bottom(r)), Math.floor(r.y - height));
      }
      for (const top of ys) {
        if (top < 0 || top > maxTop) continue;
        for (const left of xs) {
          if (left >= 0 && left <= maxLeft && clear({ left, top }, rects)) return { left, top };
        }
      }
      return null;
    }
    const outside = gap(obstacles);
    if (outside) return outside;
    const inside = gap(plates) ?? gap(cards);
    if (inside) return inside;

    // A tall panel can scroll in the largest remaining vertical gap.
    let available = 0;
    let top = 0;
    for (const y of [8, ...cards.map((plate) => Math.ceil(bottom(plate)))]) {
      let end = viewport.height - 8;
      for (const plate of cards) {
        if (bottom(plate) > y) end = Math.min(end, Math.floor(plate.y));
      }
      if (end - y > available) {
        available = end - y;
        top = y;
      }
    }
    return available >= 42 ? { left: corner.left, top, maxHeight: available } : corner;
  }

  const api = {
    resolveIslandPlacement,
    frameScaleTokens,
    resolveSubtitlePlacement,
    resolveToolbarPlacement,
    subtitleHeightEstimate,
  };
  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.OverlayGeometry = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this);
