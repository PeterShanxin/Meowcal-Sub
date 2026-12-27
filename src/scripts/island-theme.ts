import { followAppAppearance } from "../ui/theme";

/* The island, its display notice and its button at a new place take the theme: the capture frame and subtitle plate keep
   their own colours. */
document.addEventListener("DOMContentLoaded", () => {
  const island = document.getElementById("translation-island");
  const notice = document.getElementById("display-notice");
  const place = document.getElementById("area-proposal");
  if (!island || !notice || !place) return;
  const sync = () => (place.dataset.theme = notice.dataset.theme = island.dataset.theme);
  new MutationObserver(sync).observe(island, { attributeFilter: ["data-theme"] });
  void followAppAppearance(island);
});
