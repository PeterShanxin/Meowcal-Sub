import { describe, expect, it } from "vitest";
import { isKeyboardNavigation, trackInputModality } from "../../src/ui/input-modality";

const key = (k: string, mods: Partial<Record<"ctrlKey" | "metaKey" | "altKey", boolean>> = {}) =>
  Object.assign(
    new Event("keydown"),
    { key: k, ctrlKey: false, metaKey: false, altKey: false },
    mods,
  );

describe("input modality", () => {
  it("ignores modifier presses and chords", () => {
    expect(isKeyboardNavigation(key("Shift"))).toBe(false);
    expect(isKeyboardNavigation(key("CapsLock"))).toBe(false);
    expect(isKeyboardNavigation(key("s", { metaKey: true }))).toBe(false);
    expect(isKeyboardNavigation(key("Tab"))).toBe(true);
  });

  it("switches the root between keyboard and pointer", () => {
    const target = new EventTarget();
    const root = { dataset: {} as DOMStringMap };
    trackInputModality(target, root);
    target.dispatchEvent(key("Tab"));
    expect(root.dataset.input).toBe("keyboard");
    target.dispatchEvent(new Event("pointerdown"));
    expect(root.dataset.input).toBe("pointer");
    target.dispatchEvent(key("Shift"));
    expect(root.dataset.input).toBe("pointer");
  });
});
