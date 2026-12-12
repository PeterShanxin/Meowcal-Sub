import "../scripts/tauri-bridge.js";
import "../scripts/ocr-language-tags.js";
import "../ui/meowcal-setup";
import { followAppAppearance, installMotionTokens } from "../ui/theme";

installMotionTokens();
void followAppAppearance(document.documentElement).catch((error) =>
  console.warn("[Meowcal] setup could not follow the app theme", error),
);

import { initializeLocale } from "../i18n/runtime";
void initializeLocale().then((dispose) =>
  window.addEventListener("pagehide", dispose, { once: true }),
);
