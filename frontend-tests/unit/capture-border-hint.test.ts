import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { UiSnapshot } from "../../src/ui/contracts";
import {
  CAPTURE_BORDER_HINT_KEY,
  acknowledgeCaptureBorderHint,
  showsCaptureBorderHint,
} from "../../src/ui/capture-border-hint";

let stored: Map<string, string>;

beforeEach(() => {
  stored = new Map();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
  });
});

afterEach(() => vi.unstubAllGlobals());

const snapshot = (patch: Partial<UiSnapshot>) =>
  ({ running: true, captureBorder: true, ...patch }) as UiSnapshot;

it("explains the Windows 10 border while the first session runs", () => {
  expect(showsCaptureBorderHint(snapshot({}))).toBe(true);
  expect(showsCaptureBorderHint(snapshot({ running: false }))).toBe(false);
});

it("never shows on Windows 11 or when the system is unknown", () => {
  expect(showsCaptureBorderHint(snapshot({ captureBorder: false }))).toBe(false);
  expect(showsCaptureBorderHint(snapshot({ captureBorder: undefined }))).toBe(false);
});

it("stays hidden for later sessions once acknowledged", () => {
  acknowledgeCaptureBorderHint();
  expect(stored.get(CAPTURE_BORDER_HINT_KEY)).toBe("1");
  expect(showsCaptureBorderHint(snapshot({}))).toBe(false);
});
