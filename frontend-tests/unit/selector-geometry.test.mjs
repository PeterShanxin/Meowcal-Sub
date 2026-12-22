import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const {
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
} = require("../../src/scripts/selector-geometry.js");

describe("selector keyboard geometry", () => {
  it("places a keyboard user's first box across the lower screen in screen coordinates", () => {
    expect(defaultSelectionRect({ x: -1920, y: 0, width: 1920, height: 1080 })).toEqual({
      x: -1920 + 384,
      y: 810,
      width: 1152,
      height: 108,
    });
  });

  it("keeps that box tall enough for one line on a short screen", () => {
    expect(defaultSelectionRect({ x: 0, y: 0, width: 800, height: 300 }).height).toBe(40);
  });
});

describe("selector action bar placement", () => {
  const viewport = { width: 1920, height: 1080 };
  const bar = { width: 400, height: 36 };
  const place = (box, side = actionBarSide(box, viewport, bar)) =>
    actionBarPosition(box, viewport, bar, side);

  it("puts the buttons under the box, level with its left edge", () => {
    expect(place({ x: 300, y: 100, width: 600, height: 60 })).toEqual({ left: 300, top: 172 });
    expect(place({ x: 300, y: 100, width: 30, height: 60 })).toEqual({ left: 300, top: 172 });
  });

  it("puts them above a box near the bottom edge", () => {
    expect(place({ x: 300, y: 980, width: 600, height: 80 })).toEqual({ left: 300, top: 932 });
  });

  it("switches sides when the margin under the buttons would go", () => {
    expect(actionBarSide({ x: 0, y: 960, width: 60, height: 60 }, viewport, bar)).toBe("below");
    expect(actionBarSide({ x: 0, y: 961, width: 60, height: 60 }, viewport, bar)).toBe("above");
  });

  it("keeps the whole bar on screen at every edge", () => {
    expect(place({ x: 0, y: 0, width: 30, height: 15 })).toEqual({ left: 12, top: 27 });
    expect(place({ x: 1890, y: 0, width: 30, height: 15 })).toEqual({ left: 1508, top: 27 });
    expect(place({ x: 1890, y: 1065, width: 30, height: 15 })).toEqual({ left: 1508, top: 1017 });
    expect(place({ x: 0, y: 10, width: 1920, height: 1060 })).toEqual({ left: 12, top: 12 });
  });

  it("stops at the screen edge when the side is already chosen", () => {
    expect(place({ x: 300, y: 1000, width: 600, height: 80 }, "below").top).toBe(1032);
    expect(place({ x: 300, y: 0, width: 600, height: 80 }, "above").top).toBe(12);
  });
});

describe("selector geometry", () => {
  it("saves monitor-local coordinates on a display left of and above the primary", () => {
    expect(
      buildCaptureRegionPayload(
        { x: -1460, y: -400, width: 600, height: 80 },
        { left: -1560, top: -520, right: 0, bottom: 520 },
        2,
      ),
    ).toEqual({ x: 100, y: 120, width: 600, height: 80, scaleFactor: 2 });
  });

  it("normalizes forward and reverse screen drags", () => {
    expect(selectionRectFromPoints(100, 200, 340, 280)).toEqual({
      x: 100,
      y: 200,
      width: 240,
      height: 80,
    });
    expect(selectionRectFromPoints(340, 280, 100, 200)).toEqual({
      x: 100,
      y: 200,
      width: 240,
      height: 80,
    });
  });

  it("preserves zero-width and zero-height selection boundaries", () => {
    expect(selectionRectFromPoints(120, 240, 120, 300)).toEqual({
      x: 120,
      y: 240,
      width: 0,
      height: 60,
    });
    expect(meetsMinimumSelection({ width: 30, height: 15 })).toBe(true);
    expect(meetsMinimumSelection({ width: 29, height: 15 })).toBe(false);
    expect(meetsMinimumSelection({ width: 30, height: 14 })).toBe(false);
  });

  it("maps a screen rectangle into client coordinates at a non-zero origin", () => {
    expect(
      screenRectToClientRect({ x: 150, y: 260, width: 320, height: 80 }, { x: 100, y: 200 }),
    ).toEqual({ left: 50, top: 60, width: 320, height: 80 });
  });

  it("keeps negative virtual-screen origins in presentation coordinates", () => {
    expect(
      screenRectToClientRect({ x: -1820, y: -80, width: 320, height: 80 }, { x: -1920, y: -100 }),
    ).toEqual({ left: 100, top: 20, width: 320, height: 80 });
  });

  it("clamps a dim hole to viewport edges", () => {
    expect(
      clampSelectionHole({ x: -20, y: -10, width: 100, height: 80 }, { width: 640, height: 480 }),
    ).toEqual({ left: 0, top: 0, width: 80, height: 70 });

    const segments = buildDimOverlaySegments(
      { x: 600, y: 450, width: 100, height: 100 },
      { width: 640, height: 480 },
    );
    expect(segments).toEqual({
      top: { top: 0, left: 0, width: 640, height: 450 },
      bottom: { top: 480, left: 0, width: 640, height: 0 },
      left: { top: 450, left: 0, width: 600, height: 30 },
      right: { top: 450, left: 640, width: 0, height: 30 },
    });
  });

  it("persists the selected bounds without expansion while preserving fractional DPI", () => {
    expect(
      buildCaptureRegionPayload(
        { x: 105, y: 55, width: 100, height: 40 },
        { left: 100, top: 50, right: 500, bottom: 300 },
        1.25,
      ),
    ).toEqual({ x: 5, y: 5, width: 100, height: 40, scaleFactor: 1.25 });
  });

  it("clamps a selection crossing the screen edge without adding padding", () => {
    expect(
      buildCaptureRegionPayload(
        { x: 480, y: 280, width: 100, height: 40 },
        { left: 100, top: 50, right: 500, bottom: 300 },
        1.5,
      ),
    ).toEqual({ x: 380, y: 230, width: 20, height: 20, scaleFactor: 1.5 });
  });

  it("keeps the full area on a monitor with a negative desktop origin", () => {
    expect(
      buildCaptureRegionPayload(
        { x: -100, y: -50, width: 20, height: 20 },
        { left: -1920, top: -1080, right: 0, bottom: 1080 },
        1.5,
      ),
    ).toEqual({ x: 1820, y: 1030, width: 20, height: 20, scaleFactor: 1.5 });
  });
});

describe("selector bounds", () => {
  // A secondary monitor to the left of the primary one.
  const viewport = { x: -1920, y: 0, width: 1920, height: 1080 };

  it("stops a moved box at the screen edge instead of letting it leave", () => {
    expect(containRegion({ x: -40, y: 1050, width: 400, height: 60 }, viewport)).toEqual({
      x: -400,
      y: 1020,
      width: 400,
      height: 60,
    });
    expect(containRegion({ x: -2000, y: -5, width: 400, height: 60 }, viewport)).toEqual({
      x: -1920,
      y: 0,
      width: 400,
      height: 60,
    });
  });

  it("leaves a box that fits alone and shrinks one larger than the screen", () => {
    const fits = { x: -1000, y: 900, width: 600, height: 80 };
    expect(containRegion(fits, viewport)).toEqual(fits);
    expect(containRegion({ x: -1900, y: 10, width: 2400, height: 90 }, viewport)).toEqual({
      x: -1920,
      y: 10,
      width: 1920,
      height: 90,
    });
  });
});
