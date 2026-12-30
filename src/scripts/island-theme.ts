import lookout from "../assets/sketch/lookout.svg?raw";
import { followAppAppearance } from "../ui/theme";

/* The island and what belongs to it (its tips, its notice and its button at a new place) take
   the theme: the capture frame and subtitle plate keep their own colours. */
document.addEventListener("DOMContentLoaded", () => {
  const island = document.getElementById("translation-island");
  if (!island) return;
  island.querySelector(".island-cat")!.innerHTML = lookout;
  const others = ["island-tooltip", "display-notice", "area-proposal"]
    .map((id) => document.getElementById(id))
    .filter((element) => element !== null);
  const sync = () => {
    const { theme, family } = island.dataset;
    for (const element of others) Object.assign(element.dataset, { theme, family });
  };
  new MutationObserver(sync).observe(island, { attributeFilter: ["data-theme", "data-family"] });
  void followAppAppearance(island);
});
