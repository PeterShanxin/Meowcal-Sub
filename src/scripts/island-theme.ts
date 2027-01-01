import {
  followAppAppearance,
  resolveTheme,
  systemPrefersLight,
  type AppearancePreferences,
} from "../ui/theme";

/** Minimal has an island of its own; every other theme shares one light and one dark capsule. */
export function islandAppearance(chosen: AppearancePreferences): AppearancePreferences {
  if (chosen.family === "minimal") return chosen;
  const theme = resolveTheme(chosen, systemPrefersLight());
  const light = theme === "porcelain" || theme === "sketch-light";
  return { ...chosen, family: "classic", theme: light ? "porcelain" : "midnight" };
}

/* The island and what belongs to it (its tips, its notice and its button at a new place) take
   the theme: the capture frame and subtitle plate keep their own colours. */
document.addEventListener("DOMContentLoaded", () => {
  const island = document.getElementById("translation-island");
  if (!island) return;
  const others = ["island-tooltip", "display-notice", "area-proposal"]
    .map((id) => document.getElementById(id))
    .filter((element) => element !== null);
  const sync = () => {
    const { theme, family } = island.dataset;
    for (const element of others) Object.assign(element.dataset, { theme, family });
  };
  new MutationObserver(sync).observe(island, { attributeFilter: ["data-theme", "data-family"] });
  void followAppAppearance(island, (chosen) => {
    document.body.dataset.iconFamily = chosen.family;
    return islandAppearance(chosen);
  });
});
