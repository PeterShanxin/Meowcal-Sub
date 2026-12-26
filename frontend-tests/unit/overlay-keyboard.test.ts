import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setupOverlayKeyboard } from "../../src/scripts/overlay-keyboard";

class Stop {
  tabIndex = 0;
  shown = true;
  getClientRects = () => (this.shown ? [{}] : []);
  focus = vi.fn(() => (page.activeElement = this));
  blur = vi.fn(() => (page.activeElement = null));
}

const attributes = new Set<string>();
const page = { activeElement: null as Stop | null };
let gear: Stop, plate: Stop;

beforeEach(() => {
  [gear, plate] = [new Stop(), new Stop()];
  page.activeElement = null;
  attributes.clear();
  const emit = vi.fn(async () => {});
  vi.stubGlobal("HTMLElement", Stop);
  vi.stubGlobal(
    "MutationObserver",
    class {
      observe() {}
    },
  );
  vi.stubGlobal("window", {
    addEventListener: vi.fn(),
    TauriBridge: { event: { emit } },
  });
  vi.stubGlobal("document", {
    body: {
      hasAttribute: (name: string) => attributes.has(name),
      setAttribute: (name: string) => attributes.add(name),
      removeAttribute: (name: string) => attributes.delete(name),
    },
    get activeElement() {
      return page.activeElement;
    },
    getElementById: () => null,
    querySelectorAll: (selector: string) =>
      selector.includes(".subtitle-container") ? [plate] : [],
  });
});
afterEach(() => vi.unstubAllGlobals());

function keyboard() {
  const face = {
    querySelectorAll: () => [gear],
    contains: (element: unknown) => element === gear,
  } as unknown as HTMLElement;
  return setupOverlayKeyboard(face, vi.fn());
}

// Tauri hands an event sent to one window to the listeners of the other window, too.
it("takes the focus only when the shortcut is meant for the overlay", () => {
  const { shortcut } = keyboard();
  shortcut("select");
  shortcut("continue");
  expect(page.activeElement === null).toBe(true);
  expect(attributes.size).toBe(0);
  shortcut("focus");
  expect(page.activeElement === gear).toBe(true);
});

it("moves the focus to a subtitle only for the keyboard, not after a click on the island", () => {
  const { shortcut, focusAction } = keyboard();
  gear.shown = false;
  focusAction();
  expect(plate.focus).not.toHaveBeenCalled();
  gear.shown = true;
  focusAction();
  expect(gear.focus).toHaveBeenCalledOnce();
  gear.shown = false;
  shortcut("focus");
  expect(plate.focus).toHaveBeenCalledOnce();
});
