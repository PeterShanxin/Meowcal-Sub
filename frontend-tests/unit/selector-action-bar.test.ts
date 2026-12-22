import { createRequire } from "node:module";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createActionBar } from "../../src/scripts/selector-action-bar";

const require = createRequire(import.meta.url);
let resized!: () => void;

beforeEach(() => {
  vi.stubGlobal("window", {
    SelectorGeometry: require("../../src/scripts/selector-geometry.js"),
    innerWidth: 1280,
    innerHeight: 720,
    devicePixelRatio: 1.5,
  });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

function fixture(noticeShown = false) {
  const classes = new Set<string>();
  const bar = {
    offsetWidth: 400,
    offsetHeight: 36,
    style: { left: "", top: "" },
    classList: {
      add: (name: string) => classes.add(name),
      remove: (name: string) => classes.delete(name),
    },
  };
  const notice = { render: vi.fn(() => noticeShown) };
  const actions = createActionBar(bar as unknown as HTMLElement, notice);
  const at = () => [bar.style.left, bar.style.top];
  return { bar, notice, actions, classes, at };
}

it("keeps its side of the selection until the drag ends", () => {
  const { actions, classes, at } = fixture();
  actions.place({ x: 200, y: 300, width: 500, height: 60 });
  expect(at()).toEqual(["200px", "372px"]);

  actions.hold();
  expect(classes.has("held")).toBe(true);
  actions.place({ x: 260, y: 640, width: 500, height: 60 });
  expect(at()).toEqual(["260px", "672px"]);

  actions.release();
  expect(classes.has("held")).toBe(false);
  actions.place({ x: 260, y: 640, width: 500, height: 60 });
  expect(at()).toEqual(["260px", "592px"]);
});

it("returns to the screen when its own size changes", () => {
  const { bar, actions, at } = fixture();
  resized();
  expect(at()).toEqual(["", ""]);

  actions.place({ x: 868, y: 300, width: 400, height: 60 });
  expect(at()).toEqual(["868px", "372px"]);
  bar.offsetWidth = 500;
  resized();
  expect(at()).toEqual(["768px", "372px"]);

  bar.offsetWidth = 0;
  resized();
  expect(at()).toEqual(["768px", "372px"]);
});

it("starts below the hint when the large-selection notice is open", () => {
  const { actions, notice, at } = fixture(true);
  const region = { x: 8, y: 8, width: 1264, height: 704 };
  actions.place(region);
  expect(notice.render).toHaveBeenCalledWith(region, { width: 1280, height: 720 }, 1.5);
  expect(at()).toEqual(["12px", "76px"]);
});
