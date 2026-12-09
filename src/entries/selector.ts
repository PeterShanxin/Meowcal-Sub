import "../scripts/region-geometry.js";
import "../scripts/selector-geometry.js";
import "../scripts/overlay-geometry.js";
import "../scripts/tauri-bridge.js";
import "../scripts/selector.js";

import { initializeOverlayLocale } from "../scripts/overlay-i18n.js";
import { followAppAppearance } from "../ui/theme";
document.addEventListener("DOMContentLoaded", initializeOverlayLocale);
document.addEventListener("DOMContentLoaded", () => void followAppAppearance(document.body));

// The window is reused, so its bars ease in again each time it opens.
function replayEntrance(): void {
  for (const bar of document.querySelectorAll(".instructions, .screen-hint")) {
    for (const animation of bar.getAnimations()) {
      animation.cancel();
      animation.play();
    }
  }
}
document.addEventListener("DOMContentLoaded", () => {
  void window.TauriBridge.event.listen("selector-opened", replayEntrance);
});
