import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { UiSnapshot } from "../../src/ui/contracts";
import {
  GUIDES_OPENED_KEY,
  TOUR_KEYS,
  TRANSLATED_KEY,
  completeTour,
  dueTour,
  recordTranslation,
  tourSeen,
} from "../../src/ui/feature-tour-state";
import { SETUP_DONE_KEY } from "../../src/ui/setup-plan";

let stored: Map<string, string>;

beforeEach(() => {
  stored = new Map([
    [SETUP_DONE_KEY, "true"],
    [TRANSLATED_KEY, "1"],
  ]);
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
    ...patch,
  }) as UiSnapshot;

it("offers nothing until a line has been translated", () => {
  stored.delete(TRANSLATED_KEY);
  expect(dueTour(snapshot())).toBeNull();
  recordTranslation();
  expect(dueTour(snapshot())).toBe("areas");
});

it("offers each tour once, areas first", () => {
  completeTour("areas");
  expect(stored.get(TOUR_KEYS.areas)).toBe("1");
  expect(dueTour(snapshot())).toBe("find");
  completeTour("find");
  expect(dueTour(snapshot())).toBeNull();
});

it("leaves out the finding tour that the user already opened from Home", () => {
  completeTour("find");
  expect(dueTour(snapshot())).toBe("areas");
  completeTour("areas");
  expect(dueTour(snapshot())).toBeNull();
});

it.each([
  { running: true },
  { busy: "starting" },
  { engine: { phase: "busy" } },
  { screen: "settings" },
  { settingsRead: "loading" },
  { error: "Translation stopped unexpectedly. Select the subtitle area to start again." },
] satisfies Partial<UiSnapshot>[])("waits while something else has the user: %j", (patch) => {
  expect(dueTour(snapshot(patch))).toBeNull();
});

it("waits for setup", () => {
  stored.delete(SETUP_DONE_KEY);
  expect(dueTour(snapshot())).toBeNull();
});

it("knows a tour that an earlier version recorded", () => {
  stored.set("meowcal.featureTour.subtitleAreas.v1", "1");
  stored.set("meowcal.featureTour.findSubtitles.v1", "1");
  expect(tourSeen("areas")).toBe(true);
  expect(tourSeen("find")).toBe(true);
  expect(dueTour(snapshot())).toBeNull();
});

it("offers nothing to someone who went to the list of features", () => {
  stored.set(GUIDES_OPENED_KEY, "1");
  expect(dueTour(snapshot())).toBeNull();
});
