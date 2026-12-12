import { prefersReducedMotion, springCurve } from "../scripts/island-motion";

export const uiThemes = ["system", "midnight", "porcelain", "aurora", "cinema"] as const;
export type UiTheme = (typeof uiThemes)[number];
export type ResolvedTheme = Exclude<UiTheme, "system">;

export interface AppearancePreferences {
  theme: UiTheme;
  reduceMotion: boolean;
}

export const defaultAppearance: AppearancePreferences = { theme: "midnight", reduceMotion: false };

/** Where Home keeps the last appearance, so another window paints it before settings load. */
export const APPEARANCE_CACHE_KEY = "meowcal.appearance";

/** The event the main window sends so the overlay island follows the theme. */
export const APPEARANCE_EVENT = "ui-appearance-changed";

const THEME_FADE_MS = 360;
const lightScheme = () => window.matchMedia("(prefers-color-scheme: light)");

export function normalizeAppearance(value: unknown): AppearancePreferences {
  const raw = (value ?? {}) as Partial<Record<keyof AppearancePreferences, unknown>>;
  return {
    theme: uiThemes.includes(raw.theme as UiTheme) ? (raw.theme as UiTheme) : "midnight",
    reduceMotion: raw.reduceMotion === true,
  };
}

export function resolveTheme(theme: UiTheme, systemLight: boolean): ResolvedTheme {
  if (theme !== "system") return theme;
  return systemLight ? "porcelain" : "midnight";
}

/**
 * Paints `target` with the chosen theme. A change after the first paint fades
 * colours over 360 ms, unless motion is reduced.
 */
export function applyAppearance(target: HTMLElement, preferences: AppearancePreferences): void {
  const root = document.documentElement;
  root.dataset.reduceMotion = String(preferences.reduceMotion);
  const theme = resolveTheme(preferences.theme, lightScheme().matches);
  const previous = target.dataset.theme;
  if (previous === theme) return;
  if (previous && !prefersReducedMotion()) {
    target.classList.add("theme-fading");
    window.setTimeout(() => target.classList.remove("theme-fading"), THEME_FADE_MS);
  }
  target.dataset.theme = theme;
}

/**
 * Keeps `target` in the main window's theme from a window of its own: reads the
 * saved choice, then follows the main window's changes and Windows light/dark.
 */
export async function followAppAppearance(target: HTMLElement): Promise<void> {
  let current = normalizeAppearance(cachedAppearance());
  applyAppearance(target, current);
  const paint = (next: AppearancePreferences) => {
    current = next;
    applyAppearance(target, next);
  };
  let changes = 0;
  followSystemTheme(() => paint(current));
  await window.TauriBridge.event.listen(APPEARANCE_EVENT, (event) => {
    changes += 1;
    paint(normalizeAppearance(event.payload));
  });
  // A change broadcast while the saved choice is being read is newer than that read.
  const changesBeforeRead = changes;
  const settings = await window.TauriBridge.invoke<{ appearance?: unknown }>("get_settings");
  if (changes === changesBeforeRead) paint(normalizeAppearance(settings?.appearance));
}

/** Publishes the island's spring to CSS as `--ease-spring` and `--motion-spring`. */
export function installMotionTokens(): void {
  const { duration, easing } = springCurve();
  document.documentElement.style.setProperty("--ease-spring", easing);
  document.documentElement.style.setProperty("--motion-spring", `${duration}ms`);
}

/** Repaints when Windows switches between light and dark; returns the unsubscribe. */
export function followSystemTheme(onChange: () => void): () => void {
  const query = lightScheme();
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function cachedAppearance(): unknown {
  try {
    return JSON.parse(localStorage.getItem(APPEARANCE_CACHE_KEY) ?? "null");
  } catch {
    return null;
  }
}
