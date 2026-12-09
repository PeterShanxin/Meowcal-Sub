import "../scripts/region-geometry.js";
import "../scripts/selector-geometry.js";
import "../scripts/overlay-geometry.js";
import "../scripts/tauri-bridge.js";
import "../scripts/selector.js";

import { initializeOverlayLocale } from "../scripts/overlay-i18n.js";
import { followAppAppearance } from "../ui/theme";
document.addEventListener("DOMContentLoaded", initializeOverlayLocale);
document.addEventListener("DOMContentLoaded", () => void followAppAppearance(document.body));
