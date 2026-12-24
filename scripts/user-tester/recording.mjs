// A recording is every screen that was reached in the real app and what each
// action led to. A tester walks through it without a browser. The id of a screen
// comes from what is on it, so recordings of the same app can be merged.

import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { covers, DRAWN } from "./scenarios.mjs";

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
const inBox = ({ x, y, width, height }, px, py) =>
  px >= x - SNAP && py >= y - SNAP && px <= x + width + SNAP && py <= y + height + SNAP;
const area = ({ width, height }) => width * height;
const ready = ({ disabled, unavailable }) => !disabled && !unavailable;

/**
 * Turns what a hand did into a recorded action. A click on nothing is null: the
 * screen stays as it is, unless something is open that a click outside closes.
 */
export function toAction(screen, verb, args) {
  if (verb === "click") {
    const [x, y] = args.map(Number);
    const hit = screen.targets
      .filter(({ box }) => inBox(box, x, y))
      .sort((a, b) => area(a.box) - area(b.box))[0];
    if (hit) return hit.disabled ? null : `click:${targetKey(hit)}`;
    return screen.popup ? `at:${Math.round(x / 40) * 40},${Math.round(y / 40) * 40}` : null;
  }
  if (verb === "drag") {
    const points = args.map(Number);
    const near = (at, index) => Math.abs(at - DRAWN[index]) <= NEAR;
    // Two hands never do the same. A box that is as good as the recorded one is that one.
    if (screen.selecting && points.every(near)) return `drag:${DRAWN.join(",")}`;
    const grid = screen.selecting ? 10 : 40;
    return `drag:${points.map((at) => Math.round(at / grid) * grid).join(",")}`;
  }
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

/** Does the same with the keyboard: goes to the control with Tab and presses it. */
export function byKeyboard(screen, action) {
  if (action.startsWith("drag:")) return "key:Enter";
  // Enter puts the box above the subtitle.
  if (screen.drawn && !covers(screen.drawn)) return "key:ArrowDown";
  if (!action.startsWith("click:")) return action;
  const target = screen.targets.find((candidate) => action === `click:${targetKey(candidate)}`);
  if (target.role === "option") {
    const search = screen.targets.find(({ focused }) => focused);
    return search?.value === target.name ? "key:Enter" : `type:${target.name}`;
  }
  if (!target.focused) return "key:Tab";
  return target.role === "checkbox" ? "key:Space" : "key:Enter";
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
  if (screen.waiting) actions.push("wait");
  if (screen.canScroll.down) actions.push("scroll:down");
  if (screen.canScroll.up) actions.push("scroll:up");
  if (screen.popup || screen.selecting) actions.push("key:Escape");
  if (keyboard) actions.push("key:Tab", "key:Enter", "key:Space", "key:Shift+Tab");
  if (keyboard && (screen.popup || screen.selecting)) actions.push("key:ArrowDown");
  return actions;
}
