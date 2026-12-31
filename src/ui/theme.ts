import { prefersReducedMotion, springCurve } from "../scripts/island-motion";

/** The palettes of the Classic theme, which was the only one before Sketch and Minimal. */
export const uiThemes = ["system", "midnight", "porcelain", "aurora", "cinema"] as const;
export type UiTheme = (typeof uiThemes)[number];
export const themeFamilies = ["sketch", "minimal", "classic"] as const;
export type ThemeFamily = (typeof themeFamilies)[number];
export const themeModes = ["system", "light", "dark"] as const;
export type ThemeMode = (typeof themeModes)[number];
export type ResolvedTheme =
  Exclude<UiTheme, "system"> | `${Exclude<ThemeFamily, "classic">}-${"light" | "dark"}`;

/** How the theme came to be the current one, which usage statistics count apart. */
export const themeOrigins = [
  "default", // a new user who has not picked one
  "chosen", // a new user's pick
  "kept", // the look from before there were several themes
  "switched", // an earlier user's move to a new theme
  "returned", // an earlier user back on Classic after that
] as const;
export type ThemeOrigin = (typeof themeOrigins)[number];
/** What became of the one-time notice about the new themes. */
export const themeNotices = ["none", "shown", "explored"] as const;
export type ThemeNotice = (typeof themeNotices)[number];

export interface AppearancePreferences {
  family: ThemeFamily;
  /** Light or dark, for the themes that come in both. */
  mode: ThemeMode;
  /** The Classic palette. Settings saved before themes had families hold only this one. */
  theme: UiTheme;
  reduceMotion: boolean;
  origin: ThemeOrigin;
  notice: ThemeNotice;
}

export const defaultAppearance: AppearancePreferences = {
  family: "sketch",
  mode: "system",
  theme: "midnight",
  reduceMotion: false,
  origin: "default",
  notice: "none",
};

/** Where Home keeps the last appearance, so another window paints it before settings load. */
const APPEARANCE_CACHE_KEY = "meowcal.appearance";

/** The event the main window sends so the overlay island follows the theme. */
export const APPEARANCE_EVENT = "ui-appearance-changed";

const THEME_FADE_MS = 360;
const lightScheme = () => window.matchMedia("(prefers-color-scheme: light)");

/** Whether Windows asks apps to be light right now. */
export const systemPrefersLight = () => lightScheme().matches;

export function normalizeAppearance(value: unknown): AppearancePreferences {
  const raw = (value ?? {}) as Partial<Record<keyof AppearancePreferences, unknown>>;
  const one = <T extends string>(choices: readonly T[], choice: unknown, otherwise: T) =>
    choices.includes(choice as T) ? (choice as T) : otherwise;
  // A saved palette without a family is a look from before there were several themes.
  const earlier = raw.family === undefined && raw.theme !== undefined;
  return {
    family: one(themeFamilies, raw.family, earlier ? "classic" : "sketch"),
    mode: one(themeModes, raw.mode, "system"),
    theme: one(uiThemes, raw.theme, "midnight"),
    reduceMotion: raw.reduceMotion === true,
    origin: one(themeOrigins, raw.origin, earlier ? "kept" : "default"),
    notice: one(themeNotices, raw.notice, "none"),
  };
}

/**
 * The appearance for settings as they were read. Settings hold none until one has
 * been changed, so an earlier user's is the last one painted, or the Midnight that
 * every window wore before; an engine in the settings is what tells such a user
 * from a new one.
 */
export function savedAppearance(
  settings:
    | {
        appearance?: unknown;
        translation?: { localEngine?: { model?: string | null } };
      }
    | null
    | undefined,
): AppearancePreferences {
  const used = Boolean(settings?.translation?.localEngine?.model);
  return normalizeAppearance(
    settings?.appearance ?? cachedAppearance() ?? (used ? { theme: "midnight" } : undefined),
  );
}

export function chooseFamily(
  appearance: AppearancePreferences,
  family: ThemeFamily,
): AppearancePreferences {
  if (family === appearance.family) return appearance;
  const newcomer = appearance.origin === "default" || appearance.origin === "chosen";
  const origin = newcomer ? "chosen" : family === "classic" ? "returned" : "switched";
  return { ...appearance, family, origin };
}

/** Lets every window paint `preferences` before it has read the settings. */
export function rememberAppearance(preferences: AppearancePreferences): void {
  localStorage.setItem(APPEARANCE_CACHE_KEY, JSON.stringify(preferences));
}

/** The theme on screen. Until the settings arrive, that is the last one applied. */
export function shownFamily(saved: AppearancePreferences | null): ThemeFamily {
  const { family } = document.documentElement.dataset;
  return saved?.family ?? themeFamilies.find((known) => known === family) ?? "classic";
}

export function resolveTheme(
  { family, mode, theme }: Pick<AppearancePreferences, "family" | "mode" | "theme">,
  systemLight: boolean,
): ResolvedTheme {
  if (family === "classic") {
    if (theme !== "system") return theme;
    return systemLight ? "porcelain" : "midnight";
  }
  const light = mode === "system" ? systemLight : mode === "light";
  return `${family}-${light ? "light" : "dark"}`;
}

/**
 * Paints `target` with the chosen theme. A change after the first paint fades
 * colours over 360 ms, unless motion is reduced.
 */
export function applyAppearance(target: HTMLElement, preferences: AppearancePreferences): void {
  const root = document.documentElement;
  root.dataset.reduceMotion = String(preferences.reduceMotion);
  const theme = resolveTheme(preferences, systemPrefersLight());
  target.dataset.family = preferences.family;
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
 * `adapt` lets the target wear a look of its own for that choice.
 */
export async function followAppAppearance(
  target: HTMLElement,
  adapt = (chosen: AppearancePreferences) => chosen,
): Promise<void> {
  let current = normalizeAppearance(cachedAppearance());
  const paint = (next: AppearancePreferences) => {
    current = next;
    applyAppearance(target, adapt(next));
  };
  paint(current);
  let changes = 0;
  followSystemTheme(() => paint(current));
  await window.TauriBridge.event.listen(APPEARANCE_EVENT, (event) => {
    changes += 1;
    paint(normalizeAppearance(event.payload));
  });
  // A change broadcast while the saved choice is being read is newer than that read.
  const changesBeforeRead = changes;
  const settings =
    await window.TauriBridge.invoke<Parameters<typeof savedAppearance>[0]>("get_settings");
  if (changes !== changesBeforeRead) return;
  paint(savedAppearance(settings));
  // Setup runs before Home has painted anything, and leaves an engine in the settings.
  if (cachedAppearance() === null) rememberAppearance(current);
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
