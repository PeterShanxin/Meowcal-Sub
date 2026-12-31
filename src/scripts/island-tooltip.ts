/** The native overlay is normally click-through and may not receive a pointer
 * entry when a tool first becomes interactive. Use the same OS cursor sample
 * as hit testing, not the WebView's native title tooltip timer. */
export function setupIslandTooltip(island: HTMLElement) {
  const tip = document.getElementById("island-tooltip")!;
  let target: HTMLElement | null = null;
  let since = 0;
  let lastAnchor: DOMRect | undefined;
  const dwell = 450;

  function clear() {
    target = null;
    lastAnchor = undefined;
    if (!tip.hidden) tip.hidden = true;
  }

  function hover(element: Element | null) {
    if (island.hidden || island.dataset.state === "hidden") {
      clear();
      return;
    }
    const hit = element?.closest<HTMLElement>("[data-island-tooltip]");
    const focused = document.activeElement;
    const keyboard =
      document.hasFocus() &&
      focused instanceof HTMLElement &&
      focused.matches("[data-island-tooltip]:focus-visible")
        ? focused
        : null;
    const next =
      hit && island.contains(hit) ? hit : keyboard && island.contains(keyboard) ? keyboard : null;
    // Most polls are outside the island. Do no geometry reads or DOM writes
    // on that path, and reuse the existing cursor lookup.
    if (
      !next ||
      next.closest("[inert], [hidden]") ||
      island.querySelector(".language-panel:popover-open")
    ) {
      clear();
      return;
    }
    if (target !== next) {
      target = next;
      since = performance.now();
      lastAnchor = undefined;
      if (!tip.hidden) tip.hidden = true;
    }
    if (performance.now() - since < dwell) return;
    const text = next.dataset.islandTooltip;
    if (!text) {
      clear();
      return;
    }
    const anchor = next.getBoundingClientRect();
    if (!anchor.width || !anchor.height) {
      clear();
      return;
    }
    if (
      !tip.hidden &&
      tip.textContent === text &&
      lastAnchor?.x === anchor.x &&
      lastAnchor.y === anchor.y &&
      lastAnchor.width === anchor.width &&
      lastAnchor.height === anchor.height
    )
      return;
    lastAnchor = anchor;
    if (tip.textContent !== text) tip.textContent = text;
    tip.hidden = false;
    const { width, height } = tip.getBoundingClientRect();
    const x = Math.max(
      6,
      Math.min(anchor.left + (anchor.width - width) / 2, innerWidth - width - 6),
    );
    const above = anchor.top - height - 7;
    const y = above >= 6 ? above : Math.min(innerHeight - height - 6, anchor.bottom + 7);
    tip.style.left = `${Math.round(x)}px`;
    tip.style.top = `${Math.round(y)}px`;
  }

  // Do not let an old hover timer survive a click or escape.
  document.addEventListener("pointerdown", clear, true);
  new MutationObserver(() => {
    if (island.hidden || island.dataset.state === "hidden") clear();
  }).observe(island, { attributes: true, attributeFilter: ["hidden", "data-state"] });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape") clear();
  });
  window.addEventListener("blur", clear);
  return { hover, clear };
}
