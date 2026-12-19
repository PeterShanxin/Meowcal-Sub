import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { UiSnapshot } from "../../src/ui/contracts";
import {
  FEATURE_TOUR_KEY,
  completeFeatureTour,
  showsFeatureTour,
} from "../../src/ui/feature-tour-state";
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

it("shows once on an idle Home screen", () => {
  expect(showsFeatureTour(snapshot())).toBe(true);
});

it("stays gone after it is finished or skipped", () => {
  completeFeatureTour();
  expect(stored.get(FEATURE_TOUR_KEY)).toBe("1");
  expect(showsFeatureTour(snapshot())).toBe(false);
});

it("waits while a session runs, the app is busy, or another screen is open", () => {
  expect(showsFeatureTour(snapshot({ running: true }))).toBe(false);
  expect(showsFeatureTour(snapshot({ busy: "starting" }))).toBe(false);
  expect(showsFeatureTour(snapshot({ screen: "settings" }))).toBe(false);
  expect(showsFeatureTour(snapshot({ settingsRead: "loading" }))).toBe(false);
});

it("never shows before first-time setup is done", () => {
  stored.delete(SETUP_DONE_KEY);
  expect(showsFeatureTour(snapshot())).toBe(false);
});
