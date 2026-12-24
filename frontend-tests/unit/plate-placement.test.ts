import { describe, expect, it } from "vitest";
import type { CaptureRegion } from "../../src/ui/contracts";
import {
  placePlate,
  touches,
  type PlacementInput,
  type Settled,
} from "../../src/scripts/plate-placement";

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

  it("finds free room when both sides are taken, and only then covers a plate", () => {
    const taken = [
      { x: 100, y: 360, width: 400, height: 40 },
      { x: 100, y: 250, width: 400, height: 40 },
    ];
    const { placed } = placePlate(input({ taken }));
    expect(taken.some((rect) => touches(rect, placed!))).toBe(false);
    const everywhere = [{ x: 0, y: 0, ...viewport }];
    expect(placePlate(input({ taken: everywhere })).placed).toMatchObject({ y: 360 });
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

describe("placePlate with lines of changing length", () => {
  // Room for one line below, but not for two.
  const low = { x: 100, y: 660, width: 400, height: 50 };
  const spots = (heights: number[], patch: Partial<PlacementInput> = {}) => {
    let settled: Settled | undefined;
    return heights.map((height) => {
      const result = placePlate(input({ home: low, crops: [low], height, settled, ...patch }));
      settled = result.settled;
      return result.placed!;
    });
  };
  const side = (rect: { y: number }) => (rect.y > low.y ? "below" : "above");

  it("moves up once for a line that does not fit, then stays there", () => {
    const placed = spots([60, 100, 60, 100, 60]);
    expect(placed.map(side)).toEqual(["below", "above", "above", "above", "above"]);
    // The edge next to the area holds still; the plate grows away from it.
    expect(new Set(placed.slice(1).map((rect) => rect.y + rect.height))).toEqual(new Set([650]));
  });

  it("goes back below when above has no room", () => {
    const high = { x: 100, y: 80, width: 400, height: 50 };
    const settled: Settled = { side: "above", spot: high, home: high };
    const place = (height: number) =>
      placePlate(input({ home: high, crops: [high], height, settled })).placed!.y;
    expect(place(60)).toBe(10);
    expect(place(100)).toBe(140);
  });

  it("stays beside or over an area that leaves too little room below and above", () => {
    const narrow = { x: 100, y: 40, width: 400, height: 670 };
    const beside = spots([60, 100, 60, 100], { home: narrow, crops: [narrow] });
    expect(beside.map((rect) => [rect.x, rect.y + rect.height])).toEqual([
      [100, 780],
      [506, 794],
      [506, 794],
      [506, 794],
    ]);
    const wide = { ...narrow, width: 800 };
    const over = spots([60, 100, 60], { home: wide, crops: [wide], captureExcluded: true });
    expect(over.map((rect) => rect.y + rect.height)).toEqual([780, 694, 694]);
  });

  it("starts over when the area moves away", () => {
    const settled: Settled = { side: "above", spot: low, home: low };
    const at = (patch: Partial<PlacementInput>) =>
      placePlate(input({ home: low, crops: [low], settled, ...patch })).placed!.y;
    const refitted = { ...low, y: 680, height: 30 };
    expect(at({ home: refitted, crops: [refitted] })).toBe(630);
    expect(at({ home, crops: [home] })).toBe(360);
  });

  it("lets a pin win and forgets the side", () => {
    const settled: Settled = { side: "above", spot: low, home: low };
    const result = placePlate(
      input({ home: low, crops: [low], pin: { x: 120, y: 200 }, captureExcluded: true, settled }),
    );
    expect(result).toEqual({ placed: { x: 120, y: 200, width: 400, height: 40 }, covers: false });
  });

  it("leaves its side when another plate or another area is there", () => {
    const settled: Settled = { side: "above", spot: low, home: low };
    const at = (patch: Partial<PlacementInput>) =>
      placePlate(input({ home: low, crops: [low], settled, ...patch })).placed!;
    const neighbour = { x: 100, y: 600, width: 400, height: 50 };
    expect(at({ taken: [neighbour] }).y).toBe(720);
    expect(at({ crops: [low, neighbour] }).y).toBe(720);
  });

  it("holds a plate still when another area is stacked on its own", () => {
    const lower = { x: 100, y: 660, width: 800, height: 50 };
    const upper = { ...lower, y: 600 };
    let settled: Record<string, Settled | undefined> = {};
    const shown = [60, 100, 60, 100, 60].map((height) => {
      const taken: CaptureRegion[] = [];
      for (const [name, home] of Object.entries({ upper, lower })) {
        const result = placePlate(
          input({ home, crops: [upper, lower], height, taken, settled: settled[name] }),
        );
        settled = { ...settled, [name]: result.settled };
        if (result.placed) {
          expect(taken.some((rect) => touches(rect, result.placed!))).toBe(false);
          taken.push(result.placed);
        }
      }
      return taken.map((rect) => rect.y > 600);
    });
    expect(shown.slice(1)).toEqual(Array(4).fill(shown[1]));
  });
});
