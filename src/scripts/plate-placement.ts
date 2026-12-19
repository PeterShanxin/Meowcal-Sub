// Where one subtitle plate goes: the user's own spot when they chose one,
// otherwise a spot beside or over its area that stays out of what is captured.
import type { CaptureRegion } from "../ui/contracts";
import { initialPlacement, type InitialPosition } from "./area-layout";
import { clampPin, outsideCapture, placeDefaultSubtitle, type Point } from "./subtitle-pin";

type Size = { width: number; height: number };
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
}

export const touches = (a: CaptureRegion, b: CaptureRegion) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

export function placePlate(input: PlacementInput): {
  placed: CaptureRegion | null;
  covers: boolean;
} {
  const { pin, home, height, crops, taken, viewport, scale, captureExcluded, gap } = input;
  if (pin) {
    const wanted = clampPin(pin, { width: home.width, height }, viewport);
    return {
      placed: captureExcluded ? wanted : outsideCapture(wanted, crops, viewport, scale),
      covers: false,
    };
  }
  const start = initialPlacement(input.mode, home, height, viewport, gap, captureExcluded);
  if (start.covers) return { placed: clampPin(start, start, viewport), covers: true };
  const own = [home, ...crops.filter((crop) => crop !== home)];
  const place = (rect: CaptureRegion) =>
    placeDefaultSubtitle(rect, own, viewport, scale, captureExcluded);
  const first = place(start);
  if (!first || !taken.some((rect) => touches(rect, first)))
    return { placed: first, covers: false };
  // Two areas close together would put one plate on the other's: try the
  // other side of the area.
  const below = start.y > home.y;
  const flipped = place({
    ...start,
    y: below ? home.y - gap - start.height : home.y + home.height + gap,
  });
  const free = flipped && !taken.some((rect) => touches(rect, flipped));
  return { placed: free ? flipped : first, covers: false };
}
