import { describe, expect, it } from "vitest";
import {
  besidePlace,
  EMPTY_AREAS,
  MIN_AREA,
  bigEnough,
  drawnRegion,
  dropTarget,
  homeArea,
  initialPlacement,
  keepPins,
  nearestPlate,
  plateGroups,
  withPin,
  type Area,
} from "../../src/scripts/area-layout";

const area = (id: number, plate: number, x: number, y: number, width = 100, height = 40): Area => ({
  id,
  plate,
  x,
  y,
  width,
  height,
  origin: "found",
});
const viewport = { width: 1000, height: 800 };
const rect = (x: number, y: number, width = 100, height = 50) => ({ x, y, width, height });

it("starts with no areas and no automatic finding", () => {
  expect(EMPTY_AREAS).toEqual({ revision: 0, autoFind: false, areas: [], pins: [] });
});

describe("plateGroups", () => {
  it("groups areas by plate, each top to bottom then left to right", () => {
    const groups = plateGroups([
      area(1, 7, 0, 200),
      area(2, 8, 0, 50),
      area(3, 7, 300, 100),
      area(4, 7, 0, 100),
    ]);
    expect([...groups.keys()]).toEqual([8, 7]);
    expect(groups.get(7)!.map((a) => a.id)).toEqual([4, 3, 1]);
  });

  it("leaves its input untouched", () => {
    const areas = [area(1, 1, 0, 200), area(2, 1, 0, 0)];
    plateGroups(areas);
    expect(areas.map((a) => a.id)).toEqual([1, 2]);
  });
});

describe("homeArea", () => {
  it("is the area with the lowest bottom edge", () => {
    expect(homeArea([area(1, 1, 0, 100), area(2, 1, 0, 500), area(3, 1, 0, 300)])?.id).toBe(2);
  });

  it("is undefined without areas", () => {
    expect(homeArea([])).toBeUndefined();
  });
});

describe("initialPlacement", () => {
  const place = (
    mode: "below" | "above" | "cover",
    region = rect(100, 300),
    captureExcluded = false,
    height = 30,
  ) => initialPlacement(mode, region, height, viewport, 10, captureExcluded);

  it("goes below the area by the gap", () => {
    expect(place("below")).toEqual({ x: 100, width: 100, height: 30, y: 360, covers: false });
  });

  it("goes above the area when asked", () => {
    expect(place("above")).toMatchObject({ y: 260, covers: false });
  });

  it("flips above when there is no room below", () => {
    expect(place("below", rect(100, 740))).toMatchObject({ y: 700 });
  });

  it("flips below when there is no room above", () => {
    expect(place("above", rect(100, 20))).toMatchObject({ y: 80 });
  });

  it("stays on the preferred side when neither side fits", () => {
    const tall = { x: 0, y: 5, width: 100, height: 790 };
    expect(place("below", tall)).toMatchObject({ y: 805 });
    expect(place("above", tall)).toMatchObject({ y: -35 });
  });

  it("covers the area, centred, only when the overlay is hidden from capture", () => {
    expect(place("cover", rect(100, 300), true)).toEqual({
      x: 100,
      width: 100,
      height: 50,
      y: 300,
      covers: true,
    });
    expect(place("cover", rect(100, 300), true, 70)).toMatchObject({ height: 70, y: 290 });
    expect(place("cover", rect(100, 300), false)).toMatchObject({ y: 360, covers: false });
  });
});

describe("dropTarget", () => {
  const plates = [
    { plate: 1, rect: rect(0, 0) },
    { plate: 2, rect: rect(200, 0) },
  ];

  it("is the other plate under the pointer", () => {
    expect(dropTarget({ x: 250, y: 20 }, 1, plates)).toBe(2);
  });

  it("ignores the dragged plate itself", () => {
    expect(dropTarget({ x: 20, y: 20 }, 1, plates)).toBeNull();
  });

  it("is null over empty space and counts the edges as inside", () => {
    expect(dropTarget({ x: 150, y: 20 }, 1, plates)).toBeNull();
    expect(dropTarget({ x: 300, y: 50 }, 1, plates)).toBe(2);
  });
});

describe("nearestPlate", () => {
  const plates = [
    { plate: 1, rect: rect(0, 0) },
    { plate: 2, rect: rect(500, 0) },
    { plate: 3, rect: rect(0, 120) },
  ];

  it("is the other plate with the closest centre", () => {
    expect(nearestPlate(1, plates)).toBe(3);
    expect(nearestPlate(2, plates)).toBe(1);
  });

  it("is null for an unknown plate or when it is alone", () => {
    expect(nearestPlate(9, plates)).toBeNull();
    expect(nearestPlate(1, [plates[0]])).toBeNull();
  });
});

describe("drawnRegion", () => {
  it("is the rectangle between two corners in any drag direction", () => {
    expect(drawnRegion({ x: 300, y: 200 }, { x: 100, y: 50 }, viewport)).toEqual({
      x: 100,
      y: 50,
      width: 200,
      height: 150,
    });
  });

  it("stays inside the viewport and rounds to whole pixels", () => {
    expect(drawnRegion({ x: -20, y: 10.4 }, { x: 1500, y: 900 }, viewport)).toEqual({
      x: 0,
      y: 10,
      width: 1000,
      height: 790,
    });
  });
});

describe("bigEnough", () => {
  it("needs the minimum width and height", () => {
    expect(bigEnough({ x: 0, y: 0, ...MIN_AREA })).toBe(true);
    expect(bigEnough({ x: 0, y: 0, width: MIN_AREA.width - 1, height: 100 })).toBe(false);
    expect(bigEnough({ x: 0, y: 0, width: 100, height: MIN_AREA.height - 1 })).toBe(false);
  });
});

describe("keepPins", () => {
  const before = { ...EMPTY_AREAS, revision: 1, pins: [{ plate: 1, x: 10, y: 10 }] };
  const moved = withPin(withPin(before, 1, { x: 60, y: 10 }), 2, { x: 5, y: 5 });
  const scanned = { ...before, revision: 2, areas: [area(3, 3, 0, 0)] };

  it("keeps a place that is not saved yet when a scan's snapshot arrives", () => {
    const next = keepPins(scanned, moved, (plate) => plate === 1);
    expect(next.revision).toBe(2);
    expect(next.areas).toEqual(scanned.areas);
    expect(next.pins).toEqual([{ plate: 1, x: 60, y: 10 }]);
  });

  it("takes the snapshot as it is when nothing is waiting to be saved", () => {
    expect(keepPins(scanned, moved, () => false)).toBe(scanned);
  });
});

describe("the button for a new place", () => {
  const view = { width: 1280, height: 720 };
  const size = { width: 100, height: 32 };
  const used = { x: 300, y: 500, width: 600, height: 60 };
  it("goes above the place, or below it near the top edge", () => {
    const place = { x: 200, y: 200, width: 400, height: 50 };
    expect(besidePlace(place, size, used, view)).toEqual({ x: 350, y: 160 });
    expect(besidePlace({ ...place, y: 10 }, size, used, view)).toEqual({ x: 350, y: 68 });
  });
  it("keeps clear of the area in use and of the island beside it", () => {
    const below = { x: 300, y: 570, width: 600, height: 50 };
    expect(besidePlace(below, size, used, view)).toEqual({ x: 550, y: 628 });
    const above = { x: 300, y: 440, width: 600, height: 50 };
    expect(besidePlace(above, size, used, view)).toEqual({ x: 550, y: 400 });
  });
  it("stays on the screen when nothing beside the place is free", () => {
    const everywhere = { x: 0, y: 0, ...view };
    expect(besidePlace(everywhere, size, used, view)).toEqual({ x: 590, y: 344 });
  });
});
