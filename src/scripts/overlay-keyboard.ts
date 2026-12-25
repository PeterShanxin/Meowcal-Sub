/** The native shortcut arrives without a WebView keydown. Mark keyboard entry
 * explicitly so a previous pointer click cannot suppress the first ring. */
export function setupOverlayKeyboard(face: HTMLElement, reveal: () => void) {
  const body = document.body;
  const active = () => body.hasAttribute("data-overlay-keyboard");
  let leaving = false;
  const clear = () => {
    leaving = false;
    body.removeAttribute("data-overlay-keyboard");
  };

  function stops() {
    return [
      ...document.querySelectorAll<HTMLElement>("#display-notice button:enabled"),
      ...face.querySelectorAll<HTMLElement>("button:enabled"),
      ...document.querySelectorAll<HTMLElement>(
        "#area-proposal button, .subtitle-container.visible, .visible .plate-tool:enabled",
      ),
    ].filter((element) => element.tabIndex >= 0 && element.getClientRects().length);
  }

  function release() {
    if (!active()) return;
    clear();
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    void window.TauriBridge.event.emit("overlay-return-focus", null).catch(console.warn);
  }

  function focusAction() {
    // After a click the arrow keys are not meant to move a subtitle.
    const first = stops().find((element) => active() || face.contains(element));
    if (first) first.focus({ preventScroll: true });
    else release();
  }

  // A subtitle gap can hide the focused plate without blurring its DOM node.
  new MutationObserver(() => {
    if (!active() || !document.hasFocus()) return;
    const focused = document.activeElement;
    if (focused === body || focused?.closest(".subtitle-container.hidden")) focusAction();
  }).observe(document.getElementById("subtitle-plates")!, {
    subtree: true,
    childList: true,
    attributeFilter: ["class", "hidden"],
  });

  function shortcut(action: unknown) {
    // The actions meant for Home arrive here too.
    if (action !== "focus") return;
    body.setAttribute("data-overlay-keyboard", "");
    reveal();
    focusAction();
  }

  window.addEventListener("keydown", (event) => {
    if (!active() || event.defaultPrevented) return;
    if (event.key === "Escape" && !event.repeat) {
      event.preventDefault();
      leaving = true;
    }
    // Keep Tab in the tool window. Open panels own their own navigation.
    if (event.key !== "Tab" || face.querySelector('[role="dialog"]:not([hidden])')) return;
    const items = stops();
    const edge = event.shiftKey ? items[0] : items.at(-1);
    if (edge && document.activeElement === edge) {
      event.preventDefault();
      (event.shiftKey ? items.at(-1) : items[0])?.focus();
    }
  });
  // A browser leaves full screen when it sees Escape released, so the player
  // gets the focus back only after that.
  window.addEventListener("keyup", (event) => {
    if (event.key === "Escape" && leaving) release();
  });
  return { shortcut, focusAction, release, clear };
}
