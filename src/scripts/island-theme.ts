import {
  APPEARANCE_EVENT,
  applyAppearance,
  followSystemTheme,
  normalizeAppearance,
  type AppearancePreferences,
} from "../ui/theme";

/**
 * Paints the translation island in the main window's theme. Only the island
 * takes it: the capture frame and subtitle plate keep their own colours.
 */
export async function setupIslandTheme(island: HTMLElement): Promise<void> {
  let current: AppearancePreferences = normalizeAppearance(null);
  const paint = (next: AppearancePreferences) => {
    current = next;
    applyAppearance(island, next);
  };
  followSystemTheme(() => paint(current));
  await window.TauriBridge.event.listen(APPEARANCE_EVENT, (event) =>
    paint(normalizeAppearance(event.payload)),
  );
  const settings = await window.TauriBridge.invoke<{ appearance?: unknown }>("get_settings");
  paint(normalizeAppearance(settings?.appearance));
}

document.addEventListener("DOMContentLoaded", () => {
  const island = document.getElementById("translation-island");
  if (island) void setupIslandTheme(island);
});
