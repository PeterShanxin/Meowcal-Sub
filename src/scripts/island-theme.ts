import { followAppAppearance } from "../ui/theme";

// The capture frame and subtitle plates keep their own colours.
document.addEventListener("DOMContentLoaded", () => {
  const island = document.getElementById("translation-island");
  const notice = document.getElementById("display-notice");
  if (!island || !notice) return;
  const sync = () => (notice.dataset.theme = island.dataset.theme);
  new MutationObserver(sync).observe(island, { attributeFilter: ["data-theme"] });
  void followAppAppearance(island);
});
