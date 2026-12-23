import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { UiSnapshot } from "../../src/ui/contracts";
import { TOUR_KEYS, areasTourDue, completeTour, tourSeen } from "../../src/ui/feature-tour-state";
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
  ({
    screen: "home",
    settingsRead: "ready",
    running: false,
    busy: "idle",
    error: null,
    translated: true,
    ...patch,
  }) as UiSnapshot;

it("offers nothing until a line has been translated", () => {
  expect(areasTourDue(snapshot({ translated: undefined }))).toBe(false);
  expect(areasTourDue(snapshot())).toBe(true);
});

it("offers the areas tour once and never the finding tour", () => {
  completeTour("areas");
  expect(stored.get(TOUR_KEYS.areas)).toBe("1");
  expect(tourSeen("find")).toBe(false);
  expect(areasTourDue(snapshot())).toBe(false);
});

it.each([
  { running: true },
  { busy: "starting" },
  { screen: "settings" },
  { settingsRead: "loading" },
  { error: "Translation stopped unexpectedly. Select the subtitle area to start again." },
] satisfies Partial<UiSnapshot>[])("waits while something else has the user: %j", (patch) => {
  expect(areasTourDue(snapshot(patch))).toBe(false);
});

it("waits for setup", () => {
  stored.clear();
  expect(areasTourDue(snapshot())).toBe(false);
});

it("knows a tour that an earlier version recorded", () => {
  stored.set("meowcal.featureTour.subtitleAreas.v1", "1");
  stored.set("meowcal.featureTour.findSubtitles.v1", "1");
  expect(tourSeen("areas")).toBe(true);
  expect(tourSeen("find")).toBe(true);
});
