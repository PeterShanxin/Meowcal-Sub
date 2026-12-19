import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { UiSnapshot } from "../../src/ui/contracts";
import { TOUR_KEYS, completeTour, dueTour } from "../../src/ui/feature-tour-state";
import { SETUP_DONE_KEY } from "../../src/ui/setup-plan";

let stored: Map<string, string>;

beforeEach(() => {
  stored = new Map([[SETUP_DONE_KEY, "true"]]);
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  });
});

afterEach(() => vi.unstubAllGlobals());

const snapshot = (patch: Partial<UiSnapshot> = {}) =>
  ({ screen: "home", settingsRead: "ready", running: false, busy: "idle", ...patch }) as UiSnapshot;

it("offers the finding tour first, then the tour of subtitle areas, then nothing", () => {
  expect(dueTour(snapshot())).toBe("find");
  completeTour("find");
  expect(stored.get(TOUR_KEYS.find)).toBe("1");
  expect(dueTour(snapshot())).toBe("areas");
  completeTour("areas");
  expect(dueTour(snapshot())).toBeNull();
});

it("waits while a session runs, the app is busy, or another screen is open", () => {
  expect(dueTour(snapshot({ running: true }))).toBeNull();
  expect(dueTour(snapshot({ busy: "starting" }))).toBeNull();
  expect(dueTour(snapshot({ screen: "settings" }))).toBeNull();
  expect(dueTour(snapshot({ settingsRead: "loading" }))).toBeNull();
});
