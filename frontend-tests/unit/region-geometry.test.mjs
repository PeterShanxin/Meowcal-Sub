import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const {
  adjustWithArrow,
  moveRegion,
  resizeRegion,
} = require("../../src/scripts/region-geometry.js");

describe("region geometry", () => {
  it("moves a region without clamping its screen coordinates", () => {
    expect(moveRegion({ x: 100, y: 200, width: 80, height: 40 }, -120, 15)).toEqual({
      x: -20,
      y: 215,
      width: 80,
      height: 40,
    });
  });

  it.each([
    ["se", { x: 100, y: 200, width: 90, height: 45 }, 10, 5],
    ["nw", { x: 120, y: 210, width: 60, height: 30 }, 20, 10],
    ["e", { x: 100, y: 200, width: 30, height: 40 }, -100, 0],
    ["w", { x: 150, y: 200, width: 30, height: 40 }, 100, 0],
    ["n", { x: 100, y: 210, width: 80, height: 30 }, 0, 20],
    ["s", { x: 100, y: 200, width: 80, height: 30 }, 0, -20],
    ["ne", { x: 100, y: 210, width: 90, height: 30 }, 10, 20],
    ["sw", { x: 120, y: 200, width: 60, height: 30 }, 20, -20],
  ])(
    "resizes from %s against the selector's 30-pixel minimum",
    (handle, expected, deltaX, deltaY) => {
      expect(
        resizeRegion({ x: 100, y: 200, width: 80, height: 40 }, handle, deltaX, deltaY, 30),
      ).toEqual(expected);
    },
  );

  it.each([
    // The base region is only 40 tall, so the overlay's 50px floor also lifts
    // every result's height - which is the point: the frame has to stay large
    // enough to hold its own resize handles.
    ["e", { x: 100, y: 200, width: 50, height: 50 }, -40, 0],
    ["w", { x: 130, y: 200, width: 50, height: 50 }, 40, 0],
    ["n", { x: 100, y: 190, width: 80, height: 50 }, 0, 0],
    ["se", { x: 100, y: 200, width: 100, height: 60 }, 20, 20],
  ])(
    "resizes from %s against the overlay's larger 50-pixel minimum",
    (handle, expected, deltaX, deltaY) => {
      expect(
        resizeRegion({ x: 100, y: 200, width: 80, height: 40 }, handle, deltaX, deltaY, 50),
      ).toEqual(expected);
    },
  );

  it("pins the edge the user is not dragging when the minimum applies", () => {
    // Dragging the west edge past the minimum must leave the east edge where it
    // was, so the frame collapses toward the cursor rather than jumping.
    const region = { x: 100, y: 200, width: 80, height: 40 };
    const collapsed = resizeRegion(region, "w", 500, 0, 30);

    expect(collapsed.x + collapsed.width).toBe(region.x + region.width);
  });

  it("leaves the source region untouched", () => {
    const region = { x: 10, y: 20, width: 30, height: 40 };

    moveRegion(region, 5, 5);
    resizeRegion(region, "se", 5, 5, 30);

    expect(region).toEqual({ x: 10, y: 20, width: 30, height: 40 });
  });

  describe("arrow keys", () => {
    const viewport = { width: 1280, height: 720 };
    const box = { x: 256, y: 540, width: 768, height: 72 };
    const press = (region, key, resize = false) =>
      adjustWithArrow(region, key, resize, viewport, 30);

    it.each([
      ["ArrowLeft", { ...box, x: 248 }, { ...box, width: 760 }],
      ["ArrowRight", { ...box, x: 264 }, { ...box, width: 776 }],
      ["ArrowUp", { ...box, y: 532 }, { ...box, height: 64 }],
      ["ArrowDown", { ...box, y: 548 }, { ...box, height: 80 }],
    ])("%s moves the box, or resizes it from its top-left corner", (key, moved, resized) => {
      expect(press(box, key)).toEqual(moved);
      expect(press(box, key, true)).toEqual(resized);
    });

    it("stops at each screen edge without sliding or squeezing the box", () => {
      const first = { x: 3, y: 5, width: 300, height: 60 };
      expect(press(first, "ArrowLeft")).toEqual({ ...first, x: 0 });
      expect(press(first, "ArrowUp")).toEqual({ ...first, y: 0 });
      const last = { x: 977, y: 656, width: 300, height: 60 };
      expect(press(last, "ArrowRight")).toEqual({ ...last, x: 980 });
      expect(press(last, "ArrowDown")).toEqual({ ...last, y: 660 });
      expect(press(last, "ArrowRight", true)).toEqual({ ...last, width: 303 });
      expect(press(last, "ArrowDown", true)).toEqual({ ...last, height: 64 });
    });

    it("keeps the height of a low box while its width changes", () => {
      const low = { x: 100, y: 700, width: 400, height: 20 };
      expect(press(low, "ArrowRight", true)).toEqual({ ...low, width: 408 });
      expect(press(low, "ArrowUp", true)).toEqual(low);
      expect(press(low, "ArrowDown", true)).toEqual(low);
      expect(press({ ...low, y: 600 }, "ArrowDown", true).height).toBe(28);
    });

    it("keeps the smallest box usable and leaves other keys alone", () => {
      const small = { x: 0, y: 0, width: 34, height: 30 };
      expect(press(small, "ArrowLeft", true)).toEqual({ ...small, width: 30 });
      expect(press(small, "ArrowUp", true)).toEqual(small);
      expect(press(box, "Home")).toBeNull();
      expect(press(box, "toString")).toBeNull();
    });
  });
});
