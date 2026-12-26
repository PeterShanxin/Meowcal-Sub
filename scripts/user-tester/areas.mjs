// The subtitle areas of one session, by the rules of src-tauri/src/capture_areas.rs,
// capture_areas/plates.rs and capture_lane/settle.rs. Time passes only when the user
// waits, so an area is as old as the waits it has seen.

import { SCREEN } from "./scenarios.mjs";

const MAX_AREAS = 6;
const MIN_SIDE = 24;
/** Seconds without text after which the app asks about the user's area, or drops its own. */
const DRAWN_QUIET = 90;
/** Seconds without text after which the app looks for the lines of the user's only area, and
 * how long it takes to see three of them. */
const LOST = 60;
const SEEN = 15;
const FOUND_QUIET = 60;
const WRONG_GUESS = 20;
/** How long a found area must be silent to make room for a new subtitle. */
const GIVES_WAY = 15;
/** How long a removed area keeps the app from finding the same spot. Repeats add up. */
const DISMISSED = 60;
const MAX_DISMISSED = 300;
const CROWDING = 0.25;
const SAME_SPOT = 0.5;

/** Shared area as a share of the smaller rectangle. */
export function overlap(a, b) {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  if (width <= 0 || height <= 0) return 0;
  return (width * height) / Math.min(a.width * a.height, b.width * b.height);
}

const isActive = ({ since, times, forGood }) =>
  forGood || since < Math.min(DISMISSED * times, MAX_DISMISSED);

function checked(region) {
  const { x, y, width, height } = region;
  const inside =
    x >= 0 && y >= 0 && x + width <= SCREEN.width && y + height <= SCREEN.height && width > 0;
  if (!inside || width < MIN_SIDE || height < MIN_SIDE) throw "AREA_INVALID";
  return { x, y, width, height };
}

export class SubtitleAreas {
  constructor() {
    this.revision = 0;
    this.begin();
  }

  /** `saved` holds the areas and pins that the session starts with. */
  begin({ areas = [], pins = [] } = {}, { autoFind = false, limit = 0 } = {}) {
    this.list = areas.slice(0, MAX_AREAS).map(({ x, y, width, height, plate }, index) => ({
      ...{ x, y, width, height },
      id: index + 1,
      plate,
      origin: "drawn",
    }));
    this.nextId = Math.max(0, ...this.list.flatMap(({ id, plate }) => [id, plate]));
    this.pins = structuredClone(pins);
    this.dropPins();
    this.autoFind = autoFind;
    this.limit = Math.min(limit || MAX_AREAS, MAX_AREAS);
    /** How long an area has shown no text, how many lines it read, and whether the app asked. */
    this.told = new Map();
    this.dismissed = [];
    this.revision += 1;
  }

  snapshot() {
    const { revision, autoFind, list, pins } = this;
    return structuredClone({ revision, autoFind, areas: list, pins });
  }
  /** What a next session can start from. Null when there is nothing to keep. */
  toSave() {
    if (!this.list.length) return null;
    const areas = this.list.map(({ x, y, width, height, plate }) => ({
      ...{ x, y, width, height },
      plate,
    }));
    return structuredClone({ areas, pins: this.pins });
  }

  /** The user's edit. Returns what the app wants to ask because of it, if anything. */
  edit({ kind, ...edit }) {
    const suggestion = this[`edit_${kind}`](edit) ?? null;
    this.dropPins();
    this.revision += 1;
    return suggestion;
  }
  edit_add({ region }) {
    const box = checked(region);
    if (this.list.length >= MAX_AREAS) throw "AREA_LIMIT";
    this.push(box, "drawn");
  }
  edit_adjust({ id, region }) {
    const area = this.area(id);
    Object.assign(area, checked({ ...area, ...region }), { origin: "drawn" });
    this.told.delete(id);
  }
  edit_redraw({ id, region }) {
    const area = this.area(id);
    if (this.autoFind || area.origin !== "drawn") throw "AREA_INVALID";
    this.edit_adjust({ id, region });
    if (this.list.some((other) => other !== area && other.plate === area.plate)) {
      area.plate = this.nextId += 1;
    } else {
      this.edit_unpin({ plate: area.plate });
    }
  }
  edit_remove({ id }) {
    const area = this.area(id);
    this.drop(area);
    let spot = this.dismissed.find(
      (earlier) => earlier.since < MAX_DISMISSED && overlap(earlier.area, area) >= SAME_SPOT,
    );
    if (!spot) this.dismissed.push((spot = { times: 0 }));
    Object.assign(spot, { area, since: 0, times: spot.times + 1 });
    if (area.origin !== "found" || spot.times < 2) return null;
    const { x, y, width, height } = area;
    return { kind: "repeatedDelete", region: { x, y, width, height } };
  }
  edit_merge({ from, into }) {
    if (from === into || !this.hasPlate(from) || !this.hasPlate(into)) throw "AREA_NOT_FOUND";
    for (const area of this.list) if (area.plate === from) area.plate = into;
  }
  edit_split({ plate }) {
    const [, ...others] = this.list.filter((area) => area.plate === plate);
    if (!others.length) throw "AREA_NOT_FOUND";
    for (const area of others) area.plate = this.nextId += 1;
  }
  edit_pin({ plate, x, y }) {
    this.edit_unpin({ plate });
    this.pins.push({ plate, x, y });
  }
  edit_unpin({ plate }) {
    if (!this.hasPlate(plate)) throw "AREA_NOT_FOUND";
    this.pins = this.pins.filter((pin) => pin.plate !== plate);
  }
  edit_ignoreSpot({ region }) {
    this.dismissed.push({ area: region, since: 0, times: 1, forGood: true });
  }
  edit_autoFind({ on }) {
    this.autoFind = on;
  }

  /** Opens an area around a new line when the app may do so by itself. */
  find(region) {
    const known = this.list.some((area) => overlap(area, region) >= CROWDING);
    const unwanted = this.dismissed.some(
      (spot) => isActive(spot) && overlap(spot.area, region) >= CROWDING,
    );
    if (!this.autoFind || known || unwanted) return false;
    if (this.list.length >= this.limit) {
      const spare = this.list.find(
        (area) =>
          area.origin === "found" && !this.isKept(area) && this.about(area).blank >= GIVES_WAY,
      );
      if (!spare) return false;
      this.drop(spare);
    }
    this.push({ ...region }, "found");
    this.revision += 1;
    return true;
  }

  heard({ id }) {
    const { lines } = this.about({ id });
    this.told.set(id, { blank: 0, lines: lines + 1, asked: this.about({ id }).asked });
  }

  /**
   * Lets `seconds` pass in which only the areas in `reading` showed text. Returns
   * whether an area went, and the question that the app asks now.
   */
  pass(seconds, reading) {
    for (const spot of this.dismissed) spot.since += seconds;
    let went = false;
    let question = null;
    for (const area of [...this.list]) {
      const told = { ...this.about(area) };
      told.blank = reading.includes(area.id) ? 0 : told.blank + seconds;
      this.told.set(area.id, told);
      if (area.origin === "drawn") {
        // The user's only area is never worth removing. See `moved`.
        const alone = this.list.length === 1 && !this.autoFind;
        if (told.blank < DRAWN_QUIET || told.asked || alone) continue;
        told.asked = true;
        question = { kind: "quietArea", id: area.id };
      } else if (told.blank >= (told.lines ? FOUND_QUIET : WRONG_GUESS) && !this.isKept(area)) {
        this.drop(area);
        this.dropPins();
        this.revision += 1;
        went = true;
      }
    }
    return { went, question };
  }

  /** The offer to take the user's only area to `region`, where the lines are now. */
  moved(region) {
    const [area, ...others] = this.list;
    if (!area || others.length || this.autoFind || area.origin !== "drawn") return null;
    const told = this.about(area);
    if (told.blank < LOST + SEEN || told.asked) return null;
    this.told.set(area.id, { ...told, asked: true });
    return { kind: "movedArea", id: area.id, region, read: told.lines > 0 };
  }

  /**
   * What decides the next minutes and cannot be seen. Undefined when there is nothing
   * of the kind. Times stop at the value after which nothing changes any more.
   */
  hidden() {
    const told = [...this.told]
      .filter(([, { blank, asked }]) => blank || asked)
      .map(([id, { blank, lines, asked }]) => [id, Math.min(blank, DRAWN_QUIET), lines > 0, asked]);
    const spots = this.dismissed
      .filter((spot) => this.autoFind && isActive(spot))
      .map(({ area, since, times, forGood }) => [area, forGood ? 0 : since, times]);
    return told.length || spots.length ? [told, spots] : undefined;
  }

  about({ id }) {
    return this.told.get(id) ?? { blank: 0, lines: 0, asked: false };
  }
  area(id) {
    const area = this.list.find((candidate) => candidate.id === id);
    if (!area) throw "AREA_NOT_FOUND";
    return area;
  }
  hasPlate(plate) {
    return this.list.some((area) => area.plate === plate);
  }
  /** The user gave its translation a place or joined it with another one. */
  isKept({ id, plate }) {
    return (
      this.pins.some((pin) => pin.plate === plate) ||
      this.list.some((other) => other.id !== id && other.plate === plate)
    );
  }
  push(region, origin) {
    const id = (this.nextId += 1);
    this.list.push({ ...region, id, plate: id, origin });
  }
  drop({ id }) {
    this.list = this.list.filter((area) => area.id !== id);
    this.told.delete(id);
  }
  dropPins() {
    this.pins = this.pins.filter(({ plate }) => this.hasPlate(plate));
  }
}
