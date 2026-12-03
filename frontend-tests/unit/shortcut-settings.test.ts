import { expect, it } from "vitest";
import { shortcutFromKey } from "../../src/ui/shortcut-settings";

const digit = {
  code: "Digit1",
  key: "1",
  isComposing: false,
  getModifierState: () => false,
  altKey: true,
  ctrlKey: false,
  shiftKey: false,
  metaKey: false,
  repeat: false,
};

it("keeps top-row digits separate from the numpad and records logical letters", () => {
  expect(shortcutFromKey(digit)).toBe("Alt+1");
  expect(shortcutFromKey({ ...digit, code: "Digit2", key: "@" })).toBe("Alt+2");
  expect(shortcutFromKey({ ...digit, code: "KeyQ", key: "A", ctrlKey: true, shiftKey: true })).toBe(
    "Ctrl+Alt+Shift+A",
  );
  expect(shortcutFromKey({ ...digit, code: "Numpad1" })).toBeNull();
});

it("rejects system, bare, repeated and reserved commands", () => {
  expect(shortcutFromKey({ ...digit, altKey: false })).toBeNull();
  expect(shortcutFromKey({ ...digit, metaKey: true })).toBeNull();
  expect(shortcutFromKey({ ...digit, repeat: true })).toBeNull();
  expect(shortcutFromKey({ ...digit, isComposing: true })).toBeNull();
  expect(shortcutFromKey({ ...digit, getModifierState: (key) => key === "AltGraph" })).toBeNull();
  expect(shortcutFromKey({ ...digit, code: "F12" })).toBeNull();
  expect(shortcutFromKey({ ...digit, code: "F4" })).toBeNull();
  expect(shortcutFromKey({ ...digit, code: "Tab" })).toBeNull();
});
