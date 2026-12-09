import "../scripts/region-geometry.js";
import "../scripts/selector-geometry.js";
import "../scripts/overlay-geometry.js";
import "../scripts/tauri-bridge.js";
import "../scripts/selector.js";

import { initializeOverlayLocale } from "../scripts/overlay-i18n.js";
import { followAppAppearance } from "../ui/theme";
document.addEventListener("DOMContentLoaded", initializeOverlayLocale);
document.addEventListener("DOMContentLoaded", () => void followAppAppearance(document.body));

// The window is reused, so its bars ease in again each time it opens. They wait
// for the desktop snapshot to decode: until it paints, the page shows nothing and
// a running animation would finish unseen.
async function replayEntrance(): Promise<void> {
  const bars = [...document.querySelectorAll(".instructions, .screen-hint")];
  const animations = bars.flatMap((bar) => bar.getAnimations());
  for (const animation of animations) {
    animation.pause();
    animation.currentTime = 0;
  }
  const snapshot = document.querySelector<HTMLImageElement>("#desktop-snapshot");
  await snapshot?.decode().catch(() => undefined);
  await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
  for (const animation of animations) animation.play();
}
document.addEventListener("DOMContentLoaded", () => {
  void window.TauriBridge.event.listen("selector-opened", () => void replayEntrance());
});
