import { followAppAppearance } from "../ui/theme";

/* Only the island takes the theme: the capture frame and subtitle plate keep
   their own colours. */
document.addEventListener("DOMContentLoaded", () => {
  const island = document.getElementById("translation-island");
  if (island) void followAppAppearance(island);
});
