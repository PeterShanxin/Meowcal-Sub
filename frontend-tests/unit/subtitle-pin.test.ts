import { describe, expect, it } from "vitest";
import {
  afterReset,
  clampPin,
  overlaps,
  outsideCapture,
  placeDefaultSubtitle,
  resetCrossesRegion,
  resetTipPlacement,
} from "../../src/scripts/subtitle-pin";

const screen = { width: 800, height: 600 };
const crop = { x: 120, y: 180, width: 350, height: 80 };
const plate = { x: 100, y: 200, width: 350, height: 50 };

describe("screen-local plate placement", () => {
  it("clamps both edges after a drag or a width change", () => {
    expect(clampPin({ x: -100, y: 990 }, plate, screen)).toEqual({ ...plate, x: 6, y: 544 });
    expect(clampPin({ x: 900, y: -2 }, plate, screen)).toEqual({ ...plate, x: 444, y: 6 });
    expect(clampPin(plate, { ...plate, width: 800 }, screen).x).toBe(0);
    expect(clampPin(plate, plate, screen)).toEqual(plate);
  });
  it("counts touching device-pixel edges as overlapping", () => {
    expect(overlaps(plate, crop)).toBe(true);
    expect(overlaps({ ...plate, x: 470 }, crop)).toBe(true);
    expect(overlaps({ ...plate, y: 260 }, crop)).toBe(true);
  });
  it("places the fallback below, above or beside the crop and hides it when nothing fits", () => {
    expect(outsideCapture(plate, [{ ...crop, x: 500 }], screen, 1)).toEqual(plate);
    expect(outsideCapture(plate, [crop], screen, 1)?.y).toBe(266);
    expect(outsideCapture(plate, [{ ...crop, height: 420 }], screen, 1)?.y).toBe(124);
    expect(outsideCapture(plate, [{ ...crop, y: 0, width: 230, height: 600 }], screen, 1)?.x).toBe(
      356,
    );
    expect(outsideCapture(plate, [{ x: 0, y: 0, ...screen }], screen, 1)).toBeNull();
  });
});

it("spends two button tips per run and stops after a double-click in the same run", () => {
  expect(afterReset(0, false, true)).toEqual({
    showTip: true,
    tipsShown: 1,
    doubleClickUsed: false,
  });
  expect(afterReset(1, false, true).tipsShown).toBe(2);
  expect(afterReset(2, false, true).showTip).toBe(false);
  expect(afterReset(0, false, false)).toEqual({
    showTip: false,
    tipsShown: 0,
    doubleClickUsed: true,
  });
  expect(afterReset(0, true, true).showTip).toBe(false);
});

it("protects the swept rectangle of a reset and flips a centered caption at the bottom", () => {
  const above = { ...plate, y: 90 };
  const below = { ...plate, y: 350 };
  expect(resetCrossesRegion(above, below, crop)).toBe(true);
  expect(resetCrossesRegion(below, above, crop)).toBe(true);
  expect(resetCrossesRegion(below, { ...below, x: 0 }, crop)).toBe(false);
  const size = { width: 110, height: 24 };
  expect(resetTipPlacement(plate, size, screen)).toMatchObject({ x: 220, y: 254 });
  expect(resetTipPlacement({ ...plate, y: 540 }, size, screen)).toMatchObject({ x: 220, y: 512 });
});

it("uses rounded native plate components and rounded crop edges at 125% DPI", () => {
  const p = { x: 20, y: 102, width: 150, height: 47 };
  const r = { x: 20, y: 149, width: 150, height: 30 };
  expect(overlaps(p, r, 1.25)).toBe(true);
  expect(overlaps(p, { ...r, y: 152 }, 1.25)).toBe(false);
});

it("the safe fallback clears both the live crop and the region being edited", () => {
  const preview = { x: 100, y: 320, width: 350, height: 80 };
  const native = { x: 100, y: 180, width: 350, height: 80 };
  const safe = outsideCapture(plate, [preview, native], screen, 1.25);
  expect(safe).toBeTruthy();
  expect(overlaps(safe!, preview, 1.25)).toBe(false);
  expect(overlaps(safe!, native, 1.25)).toBe(false);
});

it("a near-full selection only uses the bottom inside on confirmed exclusion", () => {
  const viewport = { width: 1280, height: 720 };
  const region = { x: 8, y: 8, width: 1264, height: 704 };
  const desired = { x: 8, y: 722, width: 1264, height: 56 };
  expect(placeDefaultSubtitle(desired, [region], viewport, 1.25, false)).toBeNull();
  expect(placeDefaultSubtitle(desired, [region], viewport, 1.25, true)).toEqual({
    ...desired,
    y: 640,
  });
});
