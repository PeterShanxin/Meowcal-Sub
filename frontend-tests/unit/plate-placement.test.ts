import { describe, expect, it } from "vitest";
import { placePlate, touches, type PlacementInput } from "../../src/scripts/plate-placement";

const viewport = { width: 1000, height: 800 };
const home = { x: 100, y: 300, width: 400, height: 50 };

const input = (patch: Partial<PlacementInput> = {}): PlacementInput => ({
  pin: null,
  home,
  height: 40,
  crops: [home],
  taken: [],
  viewport,
  scale: 1,
  captureExcluded: false,
  mode: "below",
  gap: 10,
  ...patch,
});

describe("touches", () => {
  it("is true for overlapping rectangles and false for ones that only share an edge", () => {
    expect(touches(home, { x: 450, y: 320, width: 100, height: 10 })).toBe(true);
    expect(touches(home, { x: 500, y: 300, width: 100, height: 50 })).toBe(false);
    expect(touches(home, { x: 100, y: 350, width: 400, height: 50 })).toBe(false);
  });
});

describe("placePlate", () => {
  it("puts an unpinned plate below its area", () => {
    expect(placePlate(input())).toMatchObject({
      placed: { x: 100, y: 360, width: 400, height: 40 },
      covers: false,
    });
  });

  it("covers the area when the overlay is hidden from capture", () => {
    const result = placePlate(input({ mode: "cover", captureExcluded: true }));
    expect(result.covers).toBe(true);
    expect(result.placed).toMatchObject({ x: 100, width: 400 });
  });

  it("keeps a pin where the user put it when the overlay is hidden from capture", () => {
    const result = placePlate(
      input({ pin: { x: 120, y: 310 }, captureExcluded: true, mode: "cover" }),
    );
    expect(result).toEqual({
      placed: { x: 120, y: 310, width: 400, height: 40 },
      covers: false,
    });
  });

  it("moves a captured pin off the area", () => {
    const { placed } = placePlate(input({ pin: { x: 120, y: 310 } }));
    expect(placed).not.toBeNull();
    expect(touches(placed!, home)).toBe(false);
  });

  it("clamps a pin into the viewport", () => {
    const { placed } = placePlate(input({ pin: { x: 5000, y: 5000 }, captureExcluded: true }));
    expect(placed!.x + placed!.width).toBeLessThanOrEqual(viewport.width);
    expect(placed!.y + placed!.height).toBeLessThanOrEqual(viewport.height);
  });

  it("takes the other side when a neighbouring plate already sits below", () => {
    const taken = [{ x: 100, y: 360, width: 400, height: 40 }];
    const { placed, covers } = placePlate(input({ taken }));
    expect(covers).toBe(false);
    expect(placed).toMatchObject({ y: 250 });
  });

  it("keeps the first spot when the other side is also taken", () => {
    const taken = [
      { x: 100, y: 360, width: 400, height: 40 },
      { x: 100, y: 250, width: 400, height: 40 },
    ];
    expect(placePlate(input({ taken })).placed).toMatchObject({ y: 360 });
  });

  it("flips from above to below when a plate is already above", () => {
    const taken = [{ x: 100, y: 250, width: 400, height: 40 }];
    expect(placePlate(input({ mode: "above", taken })).placed).toMatchObject({ y: 360 });
  });

  it("returns no plate when a captured plate cannot avoid the areas", () => {
    const full = { x: 0, y: 0, width: 1000, height: 800 };
    expect(placePlate(input({ home: full, crops: [full] }))).toEqual({
      placed: null,
      covers: false,
    });
  });
});
