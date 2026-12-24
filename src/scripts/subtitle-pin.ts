import type { CaptureRegion } from "../ui/contracts";

export type Point = { x: number; y: number };
type Size = { width: number; height: number };
const margin = 6;

// The clip rounds the DOMRect, then scales each component. CaptureSelection
// scales the two crop edges. Keep a device pixel of clearance between them.
export function overlaps(plate: CaptureRegion, crop: CaptureRegion, scale = 1): boolean {
  const edge = (n: number) => Math.sign(n) * Math.round(Math.abs(n) * scale);
  const clip = (n: number) => edge(Math.round(n));
  const extent = (n: number) => Math.max(1, clip(n));
  const x = clip(plate.x),
    y = clip(plate.y);
  return (
    x <= edge(crop.x + crop.width) + 1 &&
    edge(crop.x) <= x + extent(plate.width) + 1 &&
    y <= edge(crop.y + crop.height) + 1 &&
    edge(crop.y) <= y + extent(plate.height) + 1
  );
}

export function clampPin(point: Point, size: Size, viewport: Size): CaptureRegion {
  const inset = (value: number, length: number, limit: number) => {
    const edge = Math.min(margin, Math.max(0, (limit - length) / 2));
    return Math.round(Math.max(edge, Math.min(value, limit - length - edge)));
  };
  return {
    width: size.width,
    height: size.height,
    x: inset(point.x, size.width, viewport.width),
    y: inset(point.y, size.height, viewport.height),
  };
}

// If the capture area fills the screen and exclusion failed, there is no safe plate.
export function outsideCapture(
  plate: CaptureRegion,
  crops: CaptureRegion[],
  viewport: Size,
  scale: number,
): CaptureRegion | null {
  const clear = (p: CaptureRegion) => crops.every((crop) => !overlaps(p, crop, scale));
  if (fitsViewport(plate, viewport) && clear(plate)) return plate;
  const candidates = crops.flatMap((region) => [
    { x: plate.x, y: region.y + region.height + margin },
    { x: plate.x, y: region.y - plate.height - margin },
    { x: region.x + region.width + margin, y: plate.y },
    { x: region.x - plate.width - margin, y: plate.y },
  ]);
  return (
    candidates
      .map((p) => clampPin(p, plate, viewport))
      .find((p) => fitsViewport(p, viewport) && clear(p)) ?? null
  );
}

function fitsViewport(plate: CaptureRegion, viewport: Size) {
  return (
    plate.x >= 0 &&
    plate.y >= 0 &&
    plate.x + plate.width <= viewport.width &&
    plate.y + plate.height <= viewport.height
  );
}

export function placeDefaultSubtitle(
  desired: CaptureRegion,
  crops: CaptureRegion[],
  viewport: Size,
  scale: number,
  captureExcluded: boolean,
): CaptureRegion | null {
  const outside = outsideCapture(desired, crops, viewport, scale);
  return outside || !captureExcluded ? outside : insideRegion(desired, crops[0], viewport);
}

/** Over the bottom of `region`, for a plate that has no room outside it. */
export function insideRegion(plate: Size, region: CaptureRegion, viewport: Size): CaptureRegion {
  const y = region.y + region.height - plate.height - 16;
  return clampPin({ x: region.x, y }, plate, viewport);
}

export function resetCrossesRegion(
  from: CaptureRegion,
  to: CaptureRegion,
  region: CaptureRegion,
  scale = 1,
) {
  const x = Math.min(from.x, to.x),
    y = Math.min(from.y, to.y);
  return overlaps(
    {
      x,
      y,
      width: Math.max(from.x + from.width, to.x + to.width) - x,
      height: Math.max(from.y + from.height, to.y + to.height) - y,
    },
    region,
    scale,
  );
}

export function resetTipPlacement(plate: CaptureRegion, size: Size, viewport: Size) {
  const below = plate.y + plate.height + 4;
  return clampPin(
    {
      x: plate.x + (plate.width - size.width) / 2,
      y: below + size.height <= viewport.height - margin ? below : plate.y - size.height - 4,
    },
    size,
    viewport,
  );
}

// Counted per app run, so a user who forgot the double-click since an earlier
// run is reminded again: the first two button resets show the tip unless the
// user has already reset by double-click in this run.
export function afterReset(tipsShown: number, doubleClickUsed: boolean, byButton: boolean) {
  const showTip = byButton && !doubleClickUsed && tipsShown < 2;
  return {
    showTip,
    tipsShown: tipsShown + Number(showTip),
    doubleClickUsed: doubleClickUsed || !byButton,
  };
}
