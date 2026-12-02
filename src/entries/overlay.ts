import "../scripts/translation-display.js";
import "../scripts/pipeline-update.js";
import "../scripts/overlay-liveness.js";
import "../scripts/overlay-session-status.js";
import "../scripts/overlay-subtitle-surface.js";
import "../scripts/overlay-hit-bounds.js";
import "../scripts/region-geometry.js";
import "../scripts/selector-geometry.js";
import "../scripts/overlay-geometry.js";
import "../scripts/overlay-appearance.js";
import "../scripts/overlay-timers.js";
import "../scripts/overlay-settings-menu.js";
import "../scripts/overlay-toolbar.js";
import "../scripts/overlay-diagnostics.js";
import "../scripts/overlay.js";
import "../scripts/tauri-bridge.js";

import { initializeOverlayLocale } from "../scripts/overlay-i18n.js";
document.addEventListener("DOMContentLoaded", initializeOverlayLocale);
