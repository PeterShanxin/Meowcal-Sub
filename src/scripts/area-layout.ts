// Pure layout rules for a session's subtitle areas and their plates.
//
// The backend owns which areas exist. This module answers where their views
// go: which areas share a plate, where a plate starts out, which plate a
// dragged plate would merge into, and where the island sits.
import type { CaptureRegion } from "../ui/contracts";

export type Area = CaptureRegion & { id: number; origin: "found" | "drawn"; plate: number };
export type PlatePin = { plate: number; x: number; y: number };
export type AreasSnapshot = {
  revision: number;
  autoFind: boolean;
  areas: Area[];
  pins: PlatePin[];
};
export type InitialPosition = "below" | "above" | "cover";
/** Something Meowcal noticed about an area that the user may want to act on. */
export type AreaSuggestion =
  | { kind: "repeatedDelete"; region: CaptureRegion }
  | { kind: "quietArea"; id: number }
  /** The subtitles are at `region` instead. `read` is false when the area never had one. */
  | { kind: "movedArea"; id: number; region: CaptureRegion; read: boolean };
type Size = { width: number; height: number };
type Point = { x: number; y: number };

export const EMPTY_AREAS: AreasSnapshot = { revision: 0, autoFind: false, areas: [], pins: [] };

/** Smallest area the user can draw or resize to. */
export const MIN_AREA = { width: 50, height: 24 };

const bottom = (region: CaptureRegion) => region.y + region.height;

export const sameRect = (a: CaptureRegion, b: CaptureRegion) =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/** Areas by plate, each group top to bottom, the way their lines are stacked. */
export function plateGroups(areas: Area[]): Map<number, Area[]> {
  const groups = new Map<number, Area[]>();
  for (const area of [...areas].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const group = groups.get(area.plate);
    if (group) group.push(area);
    else groups.set(area.plate, [area]);
  }
  return groups;
}

/** The snapshot with `plate` pinned at `point`. */
export function withPin(
  snapshot: AreasSnapshot,
  plate: number,
  point: { x: number; y: number },
): AreasSnapshot {
  const others = snapshot.pins.filter((pin) => pin.plate !== plate);
  return { ...snapshot, pins: [...others, { plate, ...point }] };
}

/**
 * A newer snapshot with the pins of `pending` plates kept from `current`: a
 * place the user has just given a plate and that is not saved yet outlives a
 * snapshot taken before it.
 */
export function keepPins(
  next: AreasSnapshot,
  current: AreasSnapshot,
  pending: (plate: number) => boolean,
): AreasSnapshot {
  const kept = current.pins.filter((pin) => pending(pin.plate));
  if (!kept.length) return next;
  const others = next.pins.filter((pin) => !kept.some((mine) => mine.plate === pin.plate));
  return { ...next, pins: [...others, ...kept] };
}

/** The area a plate is placed against: the lowest one, where subtitles usually are. */
export function homeArea(areas: Area[]): Area | undefined {
  return areas.reduce<Area | undefined>(
    (lowest, area) => (!lowest || bottom(area) > bottom(lowest) ? area : lowest),
    undefined,
  );
}

/**
 * Where a plate that the user has not moved starts out. "cover" needs the
 * overlay to be hidden from screen capture; without that the plate would be
 * read back as a subtitle, so it falls back to "below".
 */
export function initialPlacement(
  mode: InitialPosition,
  area: CaptureRegion,
  height: number,
  viewport: Size,
  gap: number,
  captureExcluded: boolean,
): CaptureRegion & { covers: boolean } {
  const base = { x: area.x, width: area.width, height };
  if (mode === "cover" && captureExcluded) {
    const tall = Math.max(height, area.height);
    return { ...base, height: tall, y: area.y + (area.height - tall) / 2, covers: true };
  }
  const below = bottom(area) + gap;
  const above = area.y - gap - height;
  const fitsBelow = below + height <= viewport.height;
  const fitsAbove = above >= 0;
  const preferAbove = mode === "above";
  const y = preferAbove
    ? fitsAbove || !fitsBelow
      ? above
      : below
    : fitsBelow || !fitsAbove
      ? below
      : above;
  return { ...base, y, covers: false };
}

/** Room the island takes beside the area it asks about. */
const ISLAND_ROOM = 56;

/** Where the button for a new place goes: outside the place, so that it covers
 * no subtitle, and clear of the area in use and of the island beside it. */
export function besidePlace(place: CaptureRegion, size: Size, used: CaptureRegion, view: Size) {
  const gap = 8;
  const x = place.x + (place.width - size.width) / 2;
  const y = place.y + (place.height - size.height) / 2;
  const spots = [
    { x, y: place.y - gap - size.height },
    { x, y: bottom(place) + gap },
    { x: place.x + place.width + gap, y },
    { x: place.x - gap - size.width, y },
  ];
  const free = ({ x, y }: Point) =>
    x >= 0 && y >= 0 && x + size.width <= view.width && y + size.height <= view.height;
  const clear = ({ x, y }: Point) =>
    x >= used.x + used.width ||
    x + size.width <= used.x ||
    y >= bottom(used) + ISLAND_ROOM ||
    y + size.height <= used.y - ISLAND_ROOM;
  return spots.find((spot) => free(spot) && clear(spot)) ?? spots.find(free) ?? { x, y };
}

const contains = (rect: CaptureRegion, point: Point) =>
  point.x >= rect.x &&
  point.x <= rect.x + rect.width &&
  point.y >= rect.y &&
  point.y <= bottom(rect);

/** The plate a dragged plate would merge into: the one under the pointer. */
export function dropTarget(
  pointer: Point,
  dragged: number,
  plates: Array<{ plate: number; rect: CaptureRegion }>,
): number | null {
  return plates.find((p) => p.plate !== dragged && contains(p.rect, pointer))?.plate ?? null;
}

/** The plate the merge button joins: the nearest other one. */
export function nearestPlate(
  from: number,
  plates: Array<{ plate: number; rect: CaptureRegion }>,
): number | null {
  const own = plates.find((p) => p.plate === from);
  if (!own) return null;
  const centre = (rect: CaptureRegion) => ({
    x: rect.x + rect.width / 2,
    y: rect.y + rect.height / 2,
  });
  const here = centre(own.rect);
  let best: { plate: number; distance: number } | null = null;
  for (const other of plates) {
    if (other.plate === from) continue;
    const there = centre(other.rect);
    const distance = Math.hypot(there.x - here.x, there.y - here.y);
    if (!best || distance < best.distance) best = { plate: other.plate, distance };
  }
  return best?.plate ?? null;
}

/** A rectangle from two corners of a drag, kept inside the viewport. */
export function drawnRegion(start: Point, end: Point, viewport: Size): CaptureRegion {
  const clamp = (value: number, limit: number) => Math.round(Math.max(0, Math.min(value, limit)));
  const x = clamp(Math.min(start.x, end.x), viewport.width);
  const y = clamp(Math.min(start.y, end.y), viewport.height);
  return {
    x,
    y,
    width: clamp(Math.max(start.x, end.x), viewport.width) - x,
    height: clamp(Math.max(start.y, end.y), viewport.height) - y,
  };
}

export const bigEnough = (region: CaptureRegion) =>
  region.width >= MIN_AREA.width && region.height >= MIN_AREA.height;
