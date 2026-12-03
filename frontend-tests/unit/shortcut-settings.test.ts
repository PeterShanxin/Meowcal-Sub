import { expect, it } from "vitest";
import { shortcutFromKey } from "../../src/ui/shortcut-settings";

const digit = {
  code: "Digit1",
  altKey: true,
  ctrlKey: false,
  shiftKey: false,
  metaKey: false,
  repeat: false,
};

it("uses the physical key code for shortcuts even with Shift pressed", () => {
  expect(shortcutFromKey(digit)).toBe("Alt+1");
  expect(shortcutFromKey({ ...digit, code: "Digit2" })).toBe("Alt+2");
  expect(shortcutFromKey({ ...digit, code: "KeyQ", ctrlKey: true, shiftKey: true })).toBe(
    "Ctrl+Alt+Shift+Q",
  );
});

it("rejects system, bare, repeated and reserved commands", () => {
  expect(shortcutFromKey({ ...digit, altKey: false })).toBeNull();
  expect(shortcutFromKey({ ...digit, metaKey: true })).toBeNull();
  expect(shortcutFromKey({ ...digit, repeat: true })).toBeNull();
  expect(shortcutFromKey({ ...digit, code: "F12" })).toBeNull();
  expect(shortcutFromKey({ ...digit, code: "F4" })).toBeNull();
  expect(shortcutFromKey({ ...digit, code: "Tab" })).toBeNull();
});
