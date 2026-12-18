import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { UiSnapshot } from "../../src/ui/contracts";
import {
  FIND_HINT_KEY,
  acknowledgeFindHint,
  showsFindHint,
} from "../../src/ui/find-subtitles-hint";

let stored: Map<string, string>;

beforeEach(() => {
  stored = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  });
});

afterEach(() => vi.unstubAllGlobals());

const snapshot = (patch: Partial<UiSnapshot> = {}, findSubtitles = true) =>
  ({ running: false, busy: "idle", settings: { findSubtitles }, ...patch }) as UiSnapshot;

it("explains Start on the idle home screen when subtitles are found automatically", () => {
  expect(showsFindHint(snapshot())).toBe(true);
});

it("stays quiet when finding is off, a session runs, or the app is busy", () => {
  expect(showsFindHint(snapshot({}, false))).toBe(false);
  expect(showsFindHint(snapshot({ running: true }))).toBe(false);
  expect(showsFindHint(snapshot({ busy: "starting" }))).toBe(false);
});

it("stays gone once acknowledged", () => {
  acknowledgeFindHint();
  expect(stored.get(FIND_HINT_KEY)).toBe("1");
  expect(showsFindHint(snapshot())).toBe(false);
});
