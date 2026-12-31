import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const {
  frameScaleTokens,
  resolveIslandPlacement,
  resolveSubtitlePlacement,
  resolveToolbarPlacement,
  subtitleHeightEstimate,
} = require("../../src/scripts/overlay-geometry.js");

describe("overlay frame scale tokens", () => {
  it.each([
    [1, 2, 8],
    [1.25, 2.4, 8],
    [1.5, 2, 8],
    [2, 2, 8],
  ])("snaps the frame ring to whole device pixels at %sx", (scaleFactor, borderCss, radiusCss) => {
    expect(frameScaleTokens(scaleFactor)).toEqual({ borderCss, radiusCss });
  });

  it.each([[undefined], [null], [0], [-1], ["1.5"], [Number.NaN]])(
    "falls back to an unscaled ring for %s",
    (scaleFactor) => {
      expect(frameScaleTokens(scaleFactor)).toEqual({ borderCss: 2, radiusCss: 8 });
    },
  );

  it("never produces a sub-pixel border that would disappear", () => {
    expect(frameScaleTokens(0.25).borderCss).toBeGreaterThan(0);
  });
});

describe("overlay subtitle placement", () => {
  const region = { x: 100, y: 200, width: 300, height: 100 };

  it("estimates the plate height from the font size only when it cannot be measured", () => {
    expect(subtitleHeightEstimate(0, 24)).toBe(88);
    expect(subtitleHeightEstimate(120, 24)).toBe(120);
  });

  it("places the plate below the capture region when it fits", () => {
    expect(resolveSubtitlePlacement(region, 1080, 0, 24, 10)).toEqual({
      left: 100,
      top: 310,
      width: 300,
      height: 88,
    });
  });

  it("places the plate above the capture region when only that fits", () => {
    expect(
      resolveSubtitlePlacement({ x: 100, y: 600, width: 300, height: 400 }, 700, 0, 24, 10),
    ).toEqual({ left: 100, top: 502, width: 300, height: 88 });
  });

  it("prefers below when neither side fits, rather than covering the captured text", () => {
    expect(
      resolveSubtitlePlacement({ x: 0, y: 40, width: 100, height: 100 }, 200, 0, 24, 10),
    ).toEqual({ left: 0, top: 150, width: 100, height: 88 });
  });

  it("treats an exactly-fitting gap below as fitting", () => {
    expect(
      resolveSubtitlePlacement({ x: 0, y: 0, width: 10, height: 10 }, 108, 0, 24, 10).top,
    ).toBe(20);
    expect(
      resolveSubtitlePlacement({ x: 0, y: 0, width: 10, height: 10 }, 107, 0, 24, 10).top,
    ).toBe(20);
  });

  it("uses the measured plate height so a hint row cannot overflow the gap", () => {
    const tall = { x: 100, y: 300, width: 300, height: 100 };

    // The estimate would fit below; the measured 220-tall plate (hint row shown)
    // does not, so the same region must flip above.
    expect(resolveSubtitlePlacement(tall, 600, 0, 24, 10).top).toBe(410);
    expect(resolveSubtitlePlacement(tall, 600, 220, 24, 10)).toEqual({
      left: 100,
      top: 70,
      width: 300,
      height: 220,
    });
  });
});

describe("overlay toolbar placement", () => {
  const viewport = { width: 560, height: 430 };
  const size = { width: 92, height: 46 };

  it.each([
    [
      { x: 0, y: 0, width: 560, height: 100 },
      { left: 446, top: 114 },
    ],
    [{ x: 0, y: 0, width: 560, height: 430 }, null],
    [
      { x: 0, y: 56, width: 560, height: 300 },
      { left: 446, top: 370 },
    ],
    [
      { x: 100, y: 180, width: 350, height: 100 },
      { left: 336, top: 124 },
    ],
    [
      { x: 0, y: 0, width: 50, height: 50 },
      { left: 64, top: 14 },
    ],
    [
      { x: 510, y: 0, width: 50, height: 50 },
      { left: 404, top: 14 },
    ],
    [
      { x: 0, y: 0, width: 50, height: 50 },
      { left: 8, top: 64 },
      { width: 140, height: 120 },
    ],
    [
      { x: 100, y: 410, width: 460, height: 20 },
      { left: 446, top: 354 },
    ],
    [
      { x: -100, y: -30, width: 350, height: 100 },
      { left: 264, top: 8 },
    ],
    // Wider than its area and held at the screen's edge, it clears the remove button.
    [
      { x: 4, y: 200, width: 80, height: 60 },
      { left: 8, top: 120 },
    ],
  ])(
    "keeps controls accessible and clear of small-frame handles for %j",
    (region, expected, screen) => {
      expect(resolveToolbarPlacement(region, screen ?? viewport, size)).toEqual(expected);
      if (expected) {
        expect(resolveIslandPlacement(region, screen ?? viewport, size, [], [])).toEqual(expected);
      }
    },
  );
});

describe.each([1, 1.25, 1.5, 2])("island on a 1024 × 768 screen at %sx", (scale) => {
  const width = Math.floor(1024 / scale);
  const height = Math.floor(768 / scale);
  const full = { x: 0, y: 0, width, height };
  const half = { ...full, height: height / 2 };
  const size = { width: 293, height: 46 };
  const corner = { left: width - 329, top: 14 };
  it("keeps a tall panel clear of a pinned plate", () => {
    const panel = { ...size, height: height - 16 };
    const plate = { ...full, y: 120, height: height - 120 };
    expect(resolveIslandPlacement(full, full, panel, [], [plate])).toEqual({
      left: corner.left,
      top: 8,
      maxHeight: 112,
    });
  });
  it.each([
    ["whole screen", full, [], [], corner],
    [
      "bottom strip",
      { ...full, y: height - 100, height: 100 },
      [],
      [],
      { left: width - 315, top: height - 156 },
    ],
    ["full height", { ...full, width: 120 }, [], [], { left: 134, top: 14 }],
    ["two halves", { ...half, y: height / 2 }, [half], [], { ...corner, top: height / 2 + 14 }],
    ["pinned translation", full, [], [{ ...full, height: 80 }], { ...corner, top: height - 60 }],
    [
      "constrained height",
      full,
      [],
      [{ ...full, y: 51, height: height - 51 }],
      { ...corner, top: 0 },
    ],
    ["tight outside gap", { ...full, y: 46, height: height - 46 }, [], [], { ...corner, top: 0 }],
    [
      "plate above the area",
      { ...full, y: height - 100, height: 100 },
      [],
      [{ ...full, y: height - 175, height: 65 }],
      { left: width - 315, top: height - 231 },
    ],
  ])("%s", (_name, area, frames, plates, expected) => {
    expect(resolveIslandPlacement(area, full, size, frames, plates)).toEqual(expected);
  });
});
