const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "AltGraph"]);

/**
 * Whether a keydown means the user is driving the UI from the keyboard.
 * Modifier presses alone, and chords such as Win+Shift+S, do not.
 */
export function isKeyboardNavigation(
  event: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey">,
): boolean {
  if (MODIFIER_KEYS.has(event.key)) return false;
  return !(event.ctrlKey || event.metaKey || event.altKey);
}

/**
 * Mirrors the last input device onto `root.dataset.input` so CSS can hide the
 * focus ring on controls that were just clicked. Chromium would otherwise show
 * it as soon as any key, even Shift, is pressed after a click.
 */
export function trackInputModality(target: EventTarget, root: { dataset: DOMStringMap }): void {
  target.addEventListener(
    "keydown",
    (event) => {
      if (isKeyboardNavigation(event as KeyboardEvent)) root.dataset.input = "keyboard";
    },
    true,
  );
  target.addEventListener(
    "pointerdown",
    () => {
      root.dataset.input = "pointer";
    },
    true,
  );
}
