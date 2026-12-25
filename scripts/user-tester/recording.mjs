// A recording is every screen that was reached in the real app and what each
// action led to. A tester walks through it without a browser. The id of a screen
// comes from what is on it, so recordings of the same app can be merged.

import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { boxAround, covers, SCREEN, SUBTITLE } from "./scenarios.mjs";

const FILE = "recording.json";

/** How an action names a control: its window, role, name and place in the order. */
export const targetKey = ({ window, role, name, nth }) => `${window}|${role}|${name}|${nth}`;

const edgeKey = (from, action) => `${from} ${action}`;

export class Recording {
  constructor(data) {
    Object.assign(this, { start: null, screens: {}, edges: {}, unstable: [], ...data });
  }

  static async load(directory) {
    const file = path.join(directory, FILE);
    return new Recording(JSON.parse(await readFile(file, "utf8")));
  }
  async save(directory) {
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, FILE), JSON.stringify(this));
  }

  /** Saves into a directory and keeps what an earlier recording there holds. */
  async saveInto(directory) {
    const known = existsSync(path.join(directory, FILE)) && (await Recording.load(directory));
    if (known) known.merge(this);
    await (known || this).save(directory);
  }

  add(screen) {
    this.screens[screen.id] ??= screen;
    this.start ??= screen.id;
  }
  connect(from, action, to) {
    this.edges[edgeKey(from, action)] = to;
  }
  next(from, action) {
    return this.edges[edgeKey(from, action)];
  }
  merge(other) {
    if (this.start && this.start !== other.start)
      throw new Error("The recordings start on different screens. Record both with the same app.");
    this.start ??= other.start;
    this.screens = { ...other.screens, ...this.screens };
    this.edges = { ...other.edges, ...this.edges };
    this.unstable = [...new Set([...this.unstable, ...other.unstable])];
  }

  /** The fewest actions from the first screen to `id`, or null. */
  pathTo(id) {
    const edges = new Map();
    for (const [key, to] of Object.entries(this.edges)) {
      const space = key.indexOf(" ");
      const from = key.slice(0, space);
      if (!edges.has(from)) edges.set(from, []);
      edges.get(from).push([key.slice(space + 1), to]);
    }
    const came = new Map([[this.start, []]]);
    const queue = [this.start];
    for (const from of queue) {
      if (from === id) return came.get(from);
      for (const [action, to] of edges.get(from) ?? [])
        if (!came.has(to)) {
          came.set(to, [...came.get(from), action]);
          queue.push(to);
        }
    }
    return null;
  }
}

const SNAP = 5;
/** As far as an edge may be off and the box still holds the subtitle. */
const NEAR = 40;
const WIDE = 160;
const inBox = ({ x, y, width, height }, px, py) =>
  px >= x - SNAP && py >= y - SNAP && px <= x + width + SNAP && py <= y + height + SNAP;
const area = ({ width, height }) => width * height;
const ready = ({ disabled, unavailable }) => !disabled && !unavailable;

/** Whether a drawn box is as good as the recorded one: near it, and around the whole line. */
function isGoodBox([x1, y1, x2, y2], line) {
  // People draw a wide box, because the next line can be longer.
  const near = [x1, y1, x2, y2].every(
    (at, index) => Math.abs(at - boxAround(line)[index]) <= (index % 2 ? NEAR : WIDE),
  );
  return near && covers({ x: x1, y: y1, width: x2 - x1, height: y2 - y1 }, line);
}

/**
 * The edge and the corners of a frame resize it, from outside up to its outline. Just
 * inside the outline, a drag moves it. See overlay.css and capture-frames.ts.
 */
const EDGE = 7;
const BAND = 5;
/** Half of a handle on the box in the selector; see selector.css. */
const HANDLE = 12;

/**
 * What a hand takes hold of at a point: a frame, the box in the selector or a
 * translation. `sides` are the edges that a resize drags, and empty for a move.
 */
export function gripAt(screen, x, y) {
  for (const grip of screen.grips ?? []) {
    const { kind, box } = grip;
    const left = x - box.x;
    const top = y - box.y;
    const right = box.x + box.width - x;
    const bottom = box.y + box.height - y;
    const inside = Math.min(left, top, right, bottom);
    if (kind === "plate" && inside >= 0) return { ...grip, sides: "" };
    if (kind === "box") {
      const at = (start, end) => [Math.abs(start), Math.abs((start - end) / 2), Math.abs(end)];
      const across = at(left, right).findIndex((away) => away <= HANDLE);
      const down = at(top, bottom).findIndex((away) => away <= HANDLE);
      const isHandle = across >= 0 && down >= 0 && !(across === 1 && down === 1);
      if (isHandle) return { ...grip, sides: ["n", "", "s"][down] + ["w", "", "e"][across] };
      if (inside >= 0) return { ...grip, sides: "" };
    }
    if (kind === "frame" && inside >= -EDGE) {
      const isCorner = Math.min(left, right) <= EDGE && Math.min(top, bottom) <= EDGE;
      const reach = isCorner ? EDGE : 0;
      const sides =
        (top <= reach ? "n" : bottom <= reach ? "s" : "") +
        (left <= reach ? "w" : right <= reach ? "e" : "");
      if (sides) return { ...grip, sides };
      if (inside < BAND) return { ...grip, sides: "" };
    }
  }
  return null;
}

/** A point that takes hold of the whole frame, just inside its outline. */
const holdFrame = ({ x, y, width }) => [Math.round(x + width / 4), y + 3];

/** The drag that puts a frame around the line. */
export function frameToLine({ box }, line) {
  const [x, y] = holdFrame(box);
  const across = Math.round(line.x + line.width / 2 - (box.x + box.width / 2));
  const down = Math.round(line.y + line.height / 2 - (box.y + box.height / 2));
  return `drag:${[x, y, x + across, y + down].join(",")}`;
}

function dragAction(screen, points) {
  const line = screen.line ?? SUBTITLE;
  const [x1, y1, x2, y2] = points;
  const grip = gripAt(screen, x1, y1);
  if (grip && !screen.drawing) {
    const { kind, box, sides } = grip;
    const keep = (at, high) => Math.min(high, Math.max(0, at));
    const moved = {
      ...box,
      x: keep(box.x + x2 - x1, SCREEN.width - box.width),
      y: keep(box.y + y2 - y1, SCREEN.height - box.height),
    };
    // Two hands never do the same. A place that is as good as the recorded one is that one.
    if (kind === "frame" && !sides && covers(moved, line)) return frameToLine(grip, line);
    const [x, y] = kind === "frame" && !sides ? holdFrame(box) : [x1, y1];
    const round = (by) => Math.round(by / 10) * 10;
    return `drag:${[x, y, x + round(x2 - x1), y + round(y2 - y1)].join(",")}`;
  }
  const drawing = screen.selecting || screen.drawing;
  if (drawing && isGoodBox(points, line)) return `drag:${boxAround(line).join(",")}`;
  const grid = drawing ? 10 : 40;
  return `drag:${points.map((at) => Math.round(at / grid) * grid).join(",")}`;
}

const holds = (outer, inner) =>
  inBox(outer, inner.x, inner.y) &&
  inBox(outer, inner.x + inner.width, inner.y + inner.height) &&
  area(outer) > area(inner);

/**
 * The control that a click means: the inner one of two that lie in each other, and of
 * two that only touch, the one that was hit nearer its middle.
 */
function clicked(hits, x, y) {
  const away = ({ box }) => Math.hypot(x - box.x - box.width / 2, y - box.y - box.height / 2);
  return hits
    .filter((hit) => !hits.some((other) => holds(hit.box, other.box)))
    .sort((a, b) => away(a) - away(b))[0];
}

/**
 * Turns what a hand did into a recorded action. A click on nothing is null: the
 * screen stays as it is, unless something is open that a click outside closes.
 */
export function toAction(screen, verb, args) {
  if (verb === "click") {
    const [x, y] = args.map(Number);
    const hit = clicked(
      screen.targets.filter(({ box }) => inBox(box, x, y)),
      x,
      y,
    );
    if (hit) return hit.disabled ? null : `click:${targetKey(hit)}`;
    return screen.popup ? `at:${Math.round(x / 40) * 40},${Math.round(y / 40) * 40}` : null;
  }
  if (verb === "drag") return dragAction(screen, args.map(Number));
  if (verb === "point")
    return `point:${args.map((at) => Math.round(Number(at) / 40) * 40).join(",")}`;
  if (verb === "scroll") return screen.canScroll[args[0]] ? `scroll:${args[0]}` : null;
  if (verb === "wait") return "wait";
  if (verb === "key" || verb === "type") return `${verb}:${args.join(" ")}`;
  throw new Error(`There is no action "${verb}".`);
}

/** The most obvious thing to do on a screen: what someone in a hurry presses. */
export function obvious(screen, area) {
  if (screen.selecting && !screen.targets.some(({ main }) => main)) return `drag:${area.join(",")}`;
  const usable = screen.targets.filter(ready);
  const main = usable.find((target) => target.main && target.window !== "overlay");
  const box = usable.findLast(
    ({ role, checked, window }) => role === "checkbox" && !checked && window === "wizard",
  );
  const blocked = screen.targets.some((target) => target.main && !ready(target));
  if (blocked && box) return `click:${targetKey(box)}`;
  if (screen.waiting || !main) return "wait";
  return `click:${targetKey(main)}`;
}

/** What someone who sets both languages first does. `pair` holds label and language. */
export function careful(screen, area, pair) {
  const usable = screen.targets.filter(ready);
  const options = usable.filter(({ role }) => role === "option");
  const button = (label) => screen.targets.find(({ name }) => name.startsWith(label));
  if (options.length) {
    // An open list takes the place of its button.
    const [, language] = pair.find(([label]) => !button(label)) ?? pair[0];
    const option = options.find(({ name }) => name === language);
    return option ? `click:${targetKey(option)}` : `type:${language}`;
  }
  const picker = pair
    .map(([label, language]) => ({ target: button(label), language }))
    .find(({ target, language }) => target && !target.name.endsWith(language))?.target;
  return picker ? `click:${targetKey(picker)}` : obvious(screen, area);
}

/** The arrow key that brings the box in the selector nearer to the subtitle. */
function towards({ drawn, line = SUBTITLE }) {
  if (drawn.y + drawn.height < line.y + line.height - 6) return "key:ArrowDown";
  if (drawn.y > line.y + 6) return "key:ArrowUp";
  return drawn.x > line.x + 20 ? "key:ArrowLeft" : "key:ArrowRight";
}

/** Does the same with the keyboard: goes to the control with Tab and presses it. */
export function byKeyboard(screen, action) {
  if (action.startsWith("drag:")) return "key:Enter";
  if (screen.drawn && !covers(screen.drawn, screen.line)) return towards(screen);
  if (!action.startsWith("click:")) return action;
  const target = screen.targets.find((candidate) => action === `click:${targetKey(candidate)}`);
  if (target.role === "option") {
    const search = screen.targets.find(({ focused }) => focused);
    return search?.value === target.name ? "key:Enter" : `type:${target.name}`;
  }
  if (!target.focused) return "key:Tab";
  return ["checkbox", "switch"].includes(target.role) ? "key:Space" : "key:Enter";
}

/** Everything worth trying once on a screen, the likeliest first. */
export function choices(screen, { keyboard = false, pair = [] } = {}) {
  const actions = [];
  let options = 0;
  for (const target of screen.targets) {
    if (target.disabled) continue;
    if (target.role === "option") {
      // A language list is long. Record the ones this user would pick.
      const wanted = pair.some(([, language]) => target.name === language);
      if (!wanted && (options += 1) > 1) continue;
    }
    actions.push(`click:${targetKey(target)}`);
  }
  if (screen.waiting || screen.filmGoesOn) actions.push("wait");
  if (screen.canScroll.down) actions.push("scroll:down");
  if (screen.canScroll.up) actions.push("scroll:up");
  if (screen.popup || screen.selecting) actions.push("key:Escape");
  if (keyboard) actions.push("key:Tab", "key:Enter", "key:Space", "key:Shift+Tab");
  if (keyboard && (screen.popup || screen.selecting)) actions.push("key:ArrowDown");
  return actions;
}
