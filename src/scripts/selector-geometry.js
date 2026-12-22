/* global module */

// Pure geometry for the capture selector.
//
// The selector adapter owns DOM state, event handlers, Tauri calls, and
// persistence. This module owns only the coordinate and rectangle decisions so
// they can be characterized without a WebView or a native window.
//
// Move and resize are not here: the overlay applies the same rules to the same
// capture region, so `region-geometry.js` owns them for both windows.
(function exposeSelectorGeometry(root, factory) {
  const api = factory();

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }

  if (root) {
    root.SelectorGeometry = api;
  }
})(typeof globalThis !== "undefined" ? globalThis : this, () => {
  function selectionRectFromPoints(startX, startY, currentX, currentY) {
    return {
      x: Math.min(startX, currentX),
      y: Math.min(startY, currentY),
      width: Math.abs(currentX - startX),
      height: Math.abs(currentY - startY),
    };
  }

  function screenRectToClientRect(rect, origin) {
    const originX = origin?.x || 0;
    const originY = origin?.y || 0;

    return {
      left: rect.x - originX,
      top: rect.y - originY,
      width: rect.width,
      height: rect.height,
    };
  }

  function clampSelectionHole(rect, viewport) {
    const clampedLeft = Math.max(0, Math.min(rect.x, viewport.width));
    const clampedTop = Math.max(0, Math.min(rect.y, viewport.height));
    const clampedRight = Math.max(clampedLeft, Math.min(rect.x + rect.width, viewport.width));
    const clampedBottom = Math.max(clampedTop, Math.min(rect.y + rect.height, viewport.height));

    return {
      left: clampedLeft,
      top: clampedTop,
      width: Math.max(0, clampedRight - clampedLeft),
      height: Math.max(0, clampedBottom - clampedTop),
    };
  }

  function buildDimOverlaySegments(rect, viewport) {
    const hole = clampSelectionHole(rect, viewport);
    const bottomTop = hole.top + hole.height;
    const rightLeft = hole.left + hole.width;

    return {
      top: { top: 0, left: 0, width: viewport.width, height: hole.top },
      bottom: {
        top: bottomTop,
        left: 0,
        width: viewport.width,
        height: Math.max(0, viewport.height - bottomTop),
      },
      left: { top: hole.top, left: 0, width: hole.left, height: hole.height },
      right: {
        top: hole.top,
        left: rightLeft,
        width: Math.max(0, viewport.width - rightLeft),
        height: hole.height,
      },
    };
  }

  function buildCaptureRegionPayload(region, windowBounds, scaleFactor) {
    const rawX = Math.round(region.x);
    const rawY = Math.round(region.y);
    const rawWidth = Math.round(region.width);
    const rawHeight = Math.round(region.height);

    let x1 = rawX;
    let y1 = rawY;
    let x2 = rawX + Math.max(1, rawWidth);
    let y2 = rawY + Math.max(1, rawHeight);

    // Persist coordinates local to this monitor, independent of desktop origin.
    x1 = Math.max(windowBounds.left, x1);
    y1 = Math.max(windowBounds.top, y1);
    x2 = Math.min(windowBounds.right, x2);
    y2 = Math.min(windowBounds.bottom, y2);

    return {
      x: x1 - windowBounds.left,
      y: y1 - windowBounds.top,
      width: Math.max(1, x2 - x1),
      height: Math.max(1, y2 - y1),
      scaleFactor,
    };
  }

  function meetsMinimumSelection(region, minWidth = 30, minHeight = 15) {
    return region.width >= minWidth && region.height >= minHeight;
  }

  // The box a keyboard user starts from: centred across the lower part of the
  // screen, where subtitles usually sit. `viewport` is in screen coordinates.
  function defaultSelectionRect(viewport) {
    const width = Math.round(viewport.width * 0.6);
    const height = Math.max(40, Math.round(viewport.height * 0.1));
    return {
      x: viewport.x + Math.round((viewport.width - width) / 2),
      y: viewport.y + Math.round(viewport.height * 0.8 - height / 2),
      width,
      height,
    };
  }

  // Space between the buttons and the box, and between the buttons and the screen edge.
  const ACTION_BAR_GAP = 12;

  // Subtitle boxes sit low on screen, so "above" is common.
  function actionBarSide(box, viewport, bar) {
    const bottom = box.y + box.height + ACTION_BAR_GAP + bar.height;
    return bottom + ACTION_BAR_GAP <= viewport.height ? "below" : "above";
  }

  // Beside the box and level with its left edge, as far as the screen allows.
  function actionBarPosition(box, viewport, bar, side) {
    const onScreen = (start, size, limit) =>
      Math.max(ACTION_BAR_GAP, Math.min(start, limit - size - ACTION_BAR_GAP));
    const top =
      side === "below" ? box.y + box.height + ACTION_BAR_GAP : box.y - ACTION_BAR_GAP - bar.height;
    return {
      left: onScreen(box.x, bar.width, viewport.width),
      top: onScreen(top, bar.height, viewport.height),
    };
  }

  // Keep the box visible on the selector's screen.
  function containRegion(region, viewport) {
    const width = Math.min(region.width, viewport.width);
    const height = Math.min(region.height, viewport.height);
    return {
      x: Math.min(Math.max(region.x, viewport.x), viewport.x + viewport.width - width),
      y: Math.min(Math.max(region.y, viewport.y), viewport.y + viewport.height - height),
      width,
      height,
    };
  }

  return {
    actionBarPosition,
    actionBarSide,
    buildCaptureRegionPayload,
    buildDimOverlaySegments,
    clampSelectionHole,
    containRegion,
    defaultSelectionRect,
    meetsMinimumSelection,
    screenRectToClientRect,
    selectionRectFromPoints,
  };
});
