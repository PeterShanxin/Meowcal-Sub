// Where one subtitle plate goes: the user's own spot when they chose one,
// otherwise a spot beside or over its area that stays out of what is captured.
// A plate keeps its side of the area while it fits there, so lines of different
// lengths do not send it back and forth.
import type { CaptureRegion } from "../ui/contracts";
import { initialPlacement, type InitialPosition } from "./area-layout";
import {
  clampPin,
  insideRegion,
  outsideCapture,
  placeDefaultSubtitle,
  type Point,
} from "./subtitle-pin";

type Size = { width: number; height: number };
type Side = "below" | "above" | "beside" | "inside";
/** The side of its area `home` a plate settled on, and the spot it took there. */
export type Settled = { side: Side; spot: CaptureRegion; home: CaptureRegion };
export interface PlacementInput {
  /** Where the user put the plate, if they did. */
  pin: Point | null | undefined;
  /** The area the plate belongs to. */
  home: CaptureRegion;
  height: number;
  /** Every area of the session. An overlay that is captured must not cover one. */
  crops: CaptureRegion[];
  /** Plates already placed in this pass. */
  taken: CaptureRegion[];
  viewport: Size;
  scale: number;
  captureExcluded: boolean;
  mode: InitialPosition;
  gap: number;
  /** The side the plate was shown on last, if it still counts. */
  settled?: Settled;
}

export const touches = (a: CaptureRegion, b: CaptureRegion) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

const bottom = (rect: CaptureRegion) => rect.y + rect.height;

function sideOf(rect: CaptureRegion, home: CaptureRegion, gap: number): Side {
  if (rect.y === bottom(home) + gap) return "below";
  if (rect.y === home.y - gap - rect.height) return "above";
  return touches(rect, home) ? "inside" : "beside";
}

/** The plate on the side it settled on, or null where it does not fit. */
function sameSide({ side, spot }: Settled, input: PlacementInput): CaptureRegion | null {
  const { home, height, crops, taken, viewport, scale, captureExcluded, gap } = input;
  const size = { width: home.width, height };
  const rect = {
    below: () => ({ ...size, x: home.x, y: bottom(home) + gap }),
    above: () => ({ ...size, x: home.x, y: home.y - gap - height }),
    // The edge that faces the area holds still.
    beside: () =>
      clampPin(
        { x: spot.x, y: spot.y >= bottom(home) ? spot.y : bottom(spot) - height },
        size,
        viewport,
      ),
    inside: () => insideRegion(size, home, viewport),
  }[side]();
  const clear =
    side === "inside" ? captureExcluded : outsideCapture(rect, crops, viewport, scale) === rect;
  return clear && !taken.some((other) => touches(other, rect)) ? rect : null;
}

export function placePlate(input: PlacementInput): {
  placed: CaptureRegion | null;
  covers: boolean;
  settled?: Settled;
} {
  const { pin, home, height, crops, viewport, scale, captureExcluded, gap, mode } = input;
  if (pin) {
    const wanted = clampPin(pin, { width: home.width, height }, viewport);
    return {
      placed: captureExcluded ? wanted : outsideCapture(wanted, crops, viewport, scale),
      covers: false,
    };
  }
  const start = initialPlacement(mode, home, height, viewport, gap, captureExcluded);
  if (start.covers) return { placed: clampPin(start, start, viewport), covers: true };
  // An area refitted to its lines still overlaps where it was; one moved away
  // starts over.
  const { settled } = input;
  if (settled && touches(settled.home, home)) {
    const kept = sameSide(settled, input);
    if (kept) return { placed: kept, covers: false, settled };
  }
  const placed = freshSpot(start, input);
  const next = placed && { side: sideOf(placed, home, gap), spot: placed, home };
  return { placed, covers: false, settled: next ?? undefined };
}

function freshSpot(start: CaptureRegion, input: PlacementInput): CaptureRegion | null {
  const { home, crops, taken, viewport, scale, captureExcluded, gap } = input;
  const own = [home, ...crops.filter((crop) => crop !== home)];
  const place = (rect: CaptureRegion) =>
    placeDefaultSubtitle(rect, own, viewport, scale, captureExcluded);
  const first = place(start);
  if (!first || !taken.some((rect) => touches(rect, first))) return first;
  // Two areas close together would put one plate on the other's: try the
  // other side of the area.
  const below = start.y > home.y;
  const flipped = place({
    ...start,
    y: below ? home.y - gap - start.height : home.y + home.height + gap,
  });
  if (flipped && !taken.some((rect) => touches(rect, flipped))) return flipped;
  return outsideCapture(start, [...own, ...taken], viewport, scale) ?? first;
}
