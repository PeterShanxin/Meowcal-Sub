// A small Windows desktop: a film, a taskbar, and the app's real pages as its
// windows. One call acts like the user's hand; `see` is what the user sees.

import { createHash } from "node:crypto";
import sharp from "sharp";
import { frame } from "./film.mjs";
import { SCREEN } from "./scenarios.mjs";
import { FIXED_ANSWERS, NativeSide } from "./native-side.mjs";
import { installNativeSide, readScreen } from "./screen.mjs";
import { targetKey } from "./recording.mjs";

const TASKBAR = { x: 0, y: 680, width: 1280, height: 40 };
const APP_BUTTON = { x: 560, y: 682, width: 160, height: 36 };
const WINDOW = { x: 300, y: 90, width: 680, height: 500 };
const WHOLE = { x: 0, y: 0, ...SCREEN };
const MAXIMIZED = { x: 0, y: 0, width: 1280, height: 680 };
const TITLE_BAR = 34;
const PAGES = {
  main: { url: "index.html", box: WINDOW, title: "Meowcal Sub" },
  wizard: { url: "wizard.html", box: WINDOW, title: "Meowcal Sub Setup" },
  selector: { url: "selector.html", box: WHOLE, title: "Select Area" },
  overlay: { url: "overlay.html", box: WHOLE, title: "Translation controls" },
};
const REAL_WINDOWS = ["wizard", "main"];
const LAYER = { main: 0, wizard: 0, overlay: 1, selector: 2 };

/** Time that passes in the app after an action, and when the user waits. */
const AFTER_ACTION_MS = 700;
const WAIT_MS = 20_000;
const TICK_MS = 175;
const LOOKS_THAT_AGREE = 3;

/** The app can close a page while it is asked something. */
const ignoreClosed = (error) => {
  if (!/closed|destroyed/.test(error.message)) throw error;
};
const within = (box, x, y) =>
  x >= box.x && y >= box.y && x < box.x + box.width && y < box.y + box.height;

export class Desktop {
  static async start(options) {
    const desktop = new Desktop(options);
    await desktop.launch();
    return desktop;
  }

  constructor({ browser, frontend, settings, scenario, version }) {
    Object.assign(this, { browser, frontend, scenario, version });
    /** The pages that have loaded, and the ones that are on their way. */
    this.pages = new Map();
    this.opening = new Map();
    this.boxes = Object.fromEntries(Object.entries(PAGES).map(([name, { box }]) => [name, box]));
    this.visible = [];
    this.cursor = { x: 640, y: 400 };
    this.clickThrough = true;
    this.errors = [];
    this.queue = [];
    /** What the user set in setup, which later pages of it do not show. */
    this.chosen = {};
    this.native = new NativeSide({
      frontend,
      settings: structuredClone(settings),
      pc: { ...scenario.pc, answers: FIXED_ANSWERS },
      desk: this,
    });
  }

  async launch() {
    const { locale } = this.scenario.pc;
    this.context = await this.browser.newContext({
      viewport: SCREEN,
      locale,
      timezoneId: "Asia/Singapore",
      reducedMotion: "reduce",
      colorScheme: "dark",
    });
    const evening = new Date("2026-12-23T20:00:00+08:00");
    // Before the clock takes them over. See `breathe`.
    await this.context.addInitScript(() => {
      const { requestAnimationFrame: frame, setTimeout: timer } = globalThis;
      globalThis.realFrame = () =>
        new Promise((done) => {
          frame.call(globalThis, done);
          timer.call(globalThis, done, 100);
        });
    });
    await this.context.clock.install({ time: evening });
    await this.context.clock.pauseAt(new Date(evening.getTime() + 1000));
    await this.context.addInitScript(installNativeSide, {
      version: this.version,
      storage: this.scenario.storage ?? {},
    });
    await this.startApp();
  }

  async startApp() {
    this.running = true;
    // The app loads its overlay before Home, and Home needs it to be listening.
    const listening = new Promise((done) => (this.overlayReady = done));
    await this.page("overlay");
    await listening;
    await this.page("main");
    await this.finish();
  }

  async page(name) {
    if (this.pages.has(name)) return this.pages.get(name);
    if (!this.opening.has(name)) this.opening.set(name, this.load(name));
    try {
      const page = await this.opening.get(name);
      this.pages.set(name, page);
      return page;
    } finally {
      this.opening.delete(name);
    }
  }

  async load(name) {
    const { width, height } = this.boxes[name];
    const page = await this.context.newPage();
    await page.setViewportSize({ width, height });
    page.on("pageerror", (error) => this.errors.push(`${name}: ${error.message}`));
    page.on("response", (response) => {
      if (response.status() >= 400)
        this.errors.push(`${name}: ${response.status()} ${response.url()}`);
    });
    await page.exposeFunction("nativeCommand", async (command, args) => {
      try {
        return { value: (await this.native.answer(command, args)) ?? null };
      } catch (error) {
        if (error instanceof Error) this.errors.push(`${command}: ${error.message}`);
        return { error: error instanceof Error ? error.message : error };
      }
    });
    await page.exposeFunction("nativeBroadcast", (event, payload) => {
      if (event === "overlay-ready") this.overlayReady();
      return this.emit(event, payload);
    });
    await page.exposeFunction("nativeCursor", () => this.cursor);
    await page.exposeFunction("nativeWindow", (action) => this.windowControl(name, action));
    await page.goto(new URL(PAGES[name].url, this.frontend.origin).href);
    await page.evaluate(() => globalThis.document.fonts.ready);
    return page;
  }

  fit(name) {
    const { width, height } = this.boxes[name];
    return this.pages.get(name).setViewportSize({ width, height });
  }

  // What the stand-in for the native side may do to the windows

  async show(name) {
    await this.page(name);
    this.raise(name);
    if (REAL_WINDOWS.includes(name)) await this.focusEvent(name);
  }
  /** App windows in the order they were used, then the two that stay on top. */
  raise(name) {
    this.hide(name);
    this.visible = [...this.visible, name].sort((a, b) => LAYER[a] - LAYER[b]);
  }
  hide(name) {
    this.visible = this.visible.filter((other) => other !== name);
  }
  focusEvent(name) {
    return this.pages
      .get(name)
      .evaluate(() => void globalThis.dispatchEvent(new globalThis.Event("focus")));
  }
  async openSelector() {
    const before = await this.picture();
    this.snapshot = `data:image/png;base64,${before.toString("base64")}`;
    await this.pages.get("selector")?.close();
    this.pages.delete("selector");
    // The app waits for the choice, so this call must not wait for the page.
    this.queue.push(() => this.show("selector"));
  }
  async emit(name, payload) {
    await Promise.all(
      [...this.pages.values()].map((page) =>
        page
          .evaluate(([event, data]) => globalThis.nativeEvent?.(event, data), [name, payload])
          .catch(ignoreClosed),
      ),
    );
  }
  later(action) {
    this.queue.push(async () => {
      await this.settle(2800);
      await action();
    });
  }
  async windowControl(name, action) {
    if (action === "minimize" || (action === "close" && name === "main")) this.hide(name);
    if (action === "close" && name === "wizard") {
      this.hide("wizard");
      await this.emit("engine-wizard-closed", { modelDownloaded: false, selectedModel: null });
    }
    if (action === "toggleMaximize") {
      this.boxes[name] = this.boxes[name] === MAXIMIZED ? WINDOW : MAXIMIZED;
      await this.fit(name);
    }
    return this.boxes[name] === MAXIMIZED;
  }
  quit() {
    this.queue.push(async () => {
      await Promise.all([...this.pages.values()].map((page) => page.close()));
      this.pages.clear();
      this.visible = [];
      this.running = false;
      this.native.job = null;
    });
  }

  /** Lets the app's timers run for `ms`, with the native side answering. */
  async settle(ms) {
    for (let passed = 0; passed < ms; passed += TICK_MS) {
      await this.context.clock.runFor(TICK_MS);
      await this.breathe();
    }
  }
  /** Lets each page draw. Motion and the closing of a dialog run on real frames. */
  async breathe() {
    for (let turn = 0; turn < 2; turn += 1)
      await Promise.all(
        [...this.pages.values()].map((page) => page.evaluate(draw).catch(ignoreClosed)),
      );
  }
  async finish(ms = AFTER_ACTION_MS) {
    await this.settle(ms);
    while (this.queue.length || this.opening.size) {
      await Promise.all(this.opening.values());
      await this.queue.shift()?.();
      await this.settle(ms);
    }
  }

  // What the user can do

  front() {
    return this.visible.findLast((name) => name !== "overlay" || this.visible.length === 1);
  }

  /** The window under a point, as Windows would pick it. */
  async under(x, y) {
    this.cursor = { x, y };
    if (this.visible.includes("selector")) return "selector";
    if (this.visible.includes("overlay")) {
      await this.pages.get("overlay").mouse.move(x, y);
      await this.settle(400);
      if (!this.clickThrough) return "overlay";
    }
    if (within(TASKBAR, x, y)) return "taskbar";
    return this.visible.findLast(
      (name) => REAL_WINDOWS.includes(name) && within(this.boxes[name], x, y),
    );
  }

  async click(x, y) {
    const name = await this.under(x, y);
    if (name === "taskbar") return within(APP_BUTTON, x, y) && this.pressAppButton();
    if (!name) return undefined;
    if (REAL_WINDOWS.includes(name)) this.raise(name);
    const box = this.boxes[name];
    return this.pages.get(name).mouse.click(x - box.x, y - box.y);
  }

  async move(name, across, down) {
    const box = this.boxes[name] === MAXIMIZED ? WINDOW : this.boxes[name];
    const keep = (at, low, high) => Math.min(high, Math.max(low, at));
    this.raise(name);
    this.boxes[name] = {
      ...box,
      x: keep(box.x + across, 100 - box.width, SCREEN.width - 100),
      y: keep(box.y + down, 0, TASKBAR.y - TITLE_BAR),
    };
    await this.fit(name);
  }

  async pressAppButton() {
    if (!this.running) return this.startApp();
    const open = REAL_WINDOWS.filter((name) => this.visible.includes(name));
    if (open.length) {
      for (const name of open) this.hide(name);
      return undefined;
    }
    const setupDone = await this.pages
      .get("main")
      .evaluate(() => globalThis.localStorage.getItem("meowcal.setupAcknowledged") === "true");
    return this.show(setupDone ? "main" : "wizard");
  }

  /** Does one action. The words are the ones of `recording.mjs`. */
  async act(action) {
    const [verb, ...rest] = action.split(":");
    const detail = rest.join(":");
    const name = this.front();
    const page = this.pages.get(name);
    // Only one page at a time has the browser's keyboard.
    if (verb === "key" || verb === "type") await page?.bringToFront();
    if (verb === "click") {
      const target = this.targets.find((candidate) => targetKey(candidate) === detail);
      if (!target) throw new Error(`There is no "${detail}" on this screen.`);
      await this.click(target.at.x, target.at.y);
    } else if (verb === "at") {
      const [x, y] = detail.split(",").map(Number);
      await this.click(x, y);
    } else if (verb === "point") {
      const [x, y] = detail.split(",").map(Number);
      const over = await this.under(x, y);
      if (over in PAGES)
        await this.pages.get(over).mouse.move(x - this.boxes[over].x, y - this.boxes[over].y);
    } else if (verb === "drag") {
      const [fromX, fromY, toX, toY] = detail.split(",").map(Number);
      const over = await this.under(fromX, fromY);
      if (REAL_WINDOWS.includes(over) && fromY < this.boxes[over].y + TITLE_BAR) {
        await this.move(over, toX - fromX, toY - fromY);
      } else if (over in PAGES) {
        const box = this.boxes[over];
        const { mouse } = this.pages.get(over);
        await mouse.move(fromX - box.x, fromY - box.y);
        await mouse.down();
        await mouse.move(toX - box.x, toY - box.y, { steps: 5 });
        await mouse.up();
        this.cursor = { x: toX, y: toY };
      }
    } else if (verb === "key") {
      const shortcut = { "Control+Alt+R": "select", "Control+Alt+T": "continue" }[detail];
      if (shortcut) await this.emit("translation-shortcut-invoked", shortcut);
      else if (page) {
        await page.keyboard.press(detail);
        // Behind the last control is the browser. In the app it is the first control again.
        const left = !(await page.evaluate(() => globalThis.document.hasFocus()));
        if (left && detail.endsWith("Tab")) await page.keyboard.press(detail);
      }
    } else if (verb === "type") {
      if (page) await page.keyboard.type(detail);
    } else if (verb === "scroll") {
      if (page) {
        const box = this.boxes[name];
        await page.mouse.move(box.width / 2, box.height / 2);
        await page.mouse.wheel(0, detail === "up" ? -260 : 260);
        // The wheel is handled off the page's own clock.
        await new Promise((done) => setTimeout(done, 120));
      }
    } else if (verb === "wait") {
      await this.native.wait();
      await this.finish();
      await this.context.clock.fastForward(WAIT_MS);
    } else throw new Error(`Unknown action: ${action}`);
    await this.finish();
  }

  // What the user sees

  async picture() {
    const { film } = this.scenario.pc;
    const background = await frame(this.browser, this.native.subtitle(), film.language);
    const layers = [
      { input: background },
      { input: Buffer.from(taskbar(this.running)), left: 0, top: TASKBAR.y },
    ];
    for (const name of this.visible) {
      const box = this.boxes[name];
      const input = await this.pages.get(name).screenshot({
        animations: "disabled",
        omitBackground: name === "overlay",
      });
      layers.push(await onScreen(input, box));
    }
    return sharp({ create: { ...SCREEN, channels: 3, background: "#090d15" } })
      .composite(layers)
      .png()
      .toBuffer();
  }

  /** Lets the app finish what it started, until several looks in a row agree. */
  async look() {
    let screen = await this.see();
    let same = 0;
    for (let tries = 0; tries < 16 && same < LOOKS_THAT_AGREE; tries += 1) {
      await this.finish(TICK_MS);
      const again = await this.see();
      // Nothing on the desktop can mean that a window is still opening.
      const settled = this.visible.length || !this.running || tries > 4;
      same = again.id === screen.id && settled ? same + 1 : 0;
      screen = again;
    }
    return screen;
  }

  /** The screen as data, with an id that is the same for the same screen. */
  async see() {
    const front = this.front() ?? "";
    const windows = {};
    const targets = [];
    const texts = [];
    for (const name of this.visible) {
      const box = this.boxes[name];
      const read = await this.pages.get(name).evaluate(readScreen);
      // The same screen has a focus ring after a key and none after a click.
      if (!this.scenario.keyboard) for (const target of read.targets) delete target.ring;
      windows[name] = read;
      const covered = (at) =>
        this.visible
          .slice(this.visible.indexOf(name) + 1)
          .some((above) => above !== "overlay" && within(this.boxes[above], at.x, at.y));
      const move = ({ x, y, ...size }) => ({ x: x + box.x, y: y + box.y, ...size });
      for (const target of read.targets) {
        const moved = { ...target, window: name, at: move(target.at), box: move(target.box) };
        if (!covered(moved.at)) targets.push(moved);
      }
      for (const text of read.texts) {
        const moved = { ...text, window: name, box: move(text.box) };
        if (!covered(moved.box)) texts.push(moved);
      }
    }
    if (!this.visible.includes("selector"))
      targets.push({
        window: "taskbar",
        role: "button",
        name: "Meowcal Sub",
        nth: 0,
        at: { x: 640, y: 700 },
        box: APP_BUTTON,
        disabled: false,
      });
    this.targets = targets;
    this.remember(windows.wizard);
    const native = this.native.summary();
    const identity = {
      front,
      visible: this.visible,
      running: this.running,
      native,
      chosen: Object.entries(this.chosen).sort(([a], [b]) => (a < b ? -1 : 1)),
      boxes: REAL_WINDOWS.map((name) => this.boxes[name]),
      windows: Object.entries(windows).map(([name, read]) => [
        name,
        read.state,
        read.phase,
        read.scroll,
        read.targets.map(({ at, box, ...rest }) => (void at, void box, rest)),
        read.texts.map(({ text }) => text),
        read.drawn,
      ]),
    };
    const id = createHash("sha256").update(JSON.stringify(identity)).digest("hex").slice(0, 12);
    const read = windows[front];
    return {
      id,
      place: [
        this.visible.join("+") || (this.running ? "hidden" : "closed"),
        read?.heading ?? "",
        windows.overlay?.state ?? "",
        native.job ? `${native.job[0]} ${native.job[1]}` : "",
      ].join(" / "),
      front: PAGES[front]?.title ?? "the film",
      targets,
      texts,
      popup: read?.popup ?? false,
      canScroll: read?.canScroll ?? { up: false, down: false },
      waiting: Boolean(native.job || this.native.session),
      selecting: front === "selector",
      drawn: read?.drawn ?? null,
      goal: native.goal,
      subtitle: this.native.subtitle(),
    };
  }

  remember(setup) {
    if (!setup) this.chosen = {};
    for (const { name, checked } of setup?.targets ?? []) {
      const [label] = this.scenario.pair.find(([start]) => name.startsWith(start)) ?? [];
      if (label) this.chosen[label] = name;
      else if (checked !== undefined) this.chosen[name] = checked;
    }
  }

  close() {
    return this.context.close();
  }
}

/** Ends each movement on a page and waits for the next picture of it. */
async function draw() {
  for (const motion of globalThis.document.getAnimations())
    if (motion.effect?.getComputedTiming().endTime !== Infinity) motion.finish();
  await globalThis.realFrame();
}

/** Cuts off what hangs over the edge of the screen. */
async function onScreen(input, { x, y, width, height }) {
  const left = Math.max(0, -x);
  const area = {
    left,
    top: 0,
    width: Math.min(width - left, SCREEN.width - Math.max(0, x)),
    height: Math.min(height, SCREEN.height - y),
  };
  const cut = left || area.width < width || area.height < height;
  return {
    input: cut ? await sharp(input).extract(area).png().toBuffer() : input,
    left: Math.max(0, x),
    top: y,
  };
}

const taskbar = (running) => `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="40">
  <rect width="1280" height="40" fill="#1b2130"/>
  <rect x="560" y="2" width="160" height="36" rx="5" fill="${running ? "#323b50" : "#232a3b"}"/>
  <rect x="570" y="11" width="18" height="18" rx="5" fill="#a695e8"/>
  <text x="596" y="25" font-family="Segoe UI, Arial" font-size="13" fill="#e8ebf2">Meowcal Sub</text>
  <text x="1240" y="25" font-family="Segoe UI, Arial" font-size="12" fill="#e8ebf2" text-anchor="middle">20:00</text>
</svg>`;
