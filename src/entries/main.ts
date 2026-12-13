import "../scripts/tauri-bridge.js";
import "../scripts/update-sources.js";
import "../scripts/ocr-language-tags.js";
import "../scripts/overlay-appearance.js";
import "../ui/meowcal-app";

import { initializeLocale } from "../i18n/runtime";
import { trackInputModality } from "../ui/input-modality";

trackInputModality(document, document.documentElement);
function preventFileNavigation(event: DragEvent) {
  if (event.dataTransfer?.types.includes("Files")) event.preventDefault();
}
document.addEventListener("dragover", preventFileNavigation);
document.addEventListener("drop", preventFileNavigation);

void initializeLocale().then((dispose) =>
  window.addEventListener("pagehide", dispose, { once: true }),
);
