import { expect, it } from "vitest";
import { setUiLanguage } from "../../src/i18n";
import { shortcutError, shortcutFromKey } from "../../src/ui/shortcut-settings";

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

it("explains allowed keys and names the attempted shortcut in both languages", () => {
  const config = { enabled: true, selectArea: "Alt+1", startSaved: "Ctrl+Alt+T" };
  try {
    setUiLanguage("en");
    expect(shortcutError("INVALID_SHORTCUT", config)).toContain("a top-row digit or F1–F11");
    expect(shortcutError("SAVED_SHORTCUT_IN_USE", config)).toBe("Ctrl+Alt+T is already in use.");
    setUiLanguage("zh-CN");
    expect(shortcutError("INVALID_SHORTCUT", config)).toContain("主键盘区数字键");
    expect(shortcutError("SELECT_SHORTCUT_IN_USE", config)).toBe("Alt+1 已被占用。");
  } finally {
    setUiLanguage("system");
  }
});
