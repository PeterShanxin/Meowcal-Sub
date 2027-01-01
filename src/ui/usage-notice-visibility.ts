/** A notice needs to be readable, not just mounted or intersecting by a pixel. */
export function observeReadableNotice(
  host: HTMLElement,
  shown: () => void,
  selector = ".usage-notice-copy, .usage-notice-actions button",
): () => void {
  const parts = Array.from(host.querySelectorAll<HTMLElement>(selector));
  const visible = new Set<Element>();
  let active = true;
  let frame = 0;
  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting && entry.intersectionRatio >= 1) visible.add(entry.target);
        else visible.delete(entry.target);
      }
      schedule();
    },
    { threshold: 1 },
  );
  const stop = () => {
    active = false;
    observer.disconnect();
    cancelAnimationFrame(frame);
    document.removeEventListener("visibilitychange", schedule);
    document.removeEventListener("scroll", schedule, true);
    document.removeEventListener("close", schedule, true);
    window.removeEventListener("resize", schedule);
    host.removeEventListener("animationend", schedule);
    host.removeEventListener("transitionend", schedule);
  };
  function readable(part: HTMLElement) {
    const rect = part.getBoundingClientRect();
    if (!rect.width || !rect.height || part.closest("[inert]")) return false;
    if (
      typeof part.checkVisibility === "function" &&
      !part.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    ) {
      return false;
    }
    // Sticky controls or a different overlay can cover an intersecting box.
    return [
      [rect.left + 1, rect.top + 1],
      [rect.right - 1, rect.bottom - 1],
      [rect.left + rect.width / 2, rect.top + rect.height / 2],
    ].every(([x, y]) => {
      const hit = document.elementFromPoint(x, y);
      // Disabled notice buttons may let hit testing reach their own container.
      return hit && (part.contains(hit) || (host.contains(hit) && hit.contains(part)));
    });
  }
  function schedule() {
    if (!active || frame || document.visibilityState !== "visible") return;
    if (!parts.length || visible.size !== parts.length) return;
    // Let the intersecting layout paint before acknowledging the notice.
    // Decorative sibling animations (such as the Sketch cat's looping gaze)
    // cannot move, cover, or fade these notice parts.
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (
          !active ||
          !host.isConnected ||
          document.visibilityState !== "visible" ||
          visible.size !== parts.length ||
          (typeof host.getAnimations === "function" &&
            host.getAnimations({ subtree: true }).some((animation) => {
              const target = (animation.effect as KeyframeEffect | null)?.target;
              return (
                animation.playState === "running" &&
                target instanceof Element &&
                parts.some((part) => target.contains(part) || part.contains(target))
              );
            })) ||
          !parts.every(readable)
        ) {
          return;
        }
        stop();
        shown();
      });
    });
  }
  for (const part of parts) observer.observe(part);
  document.addEventListener("visibilitychange", schedule);
  document.addEventListener("scroll", schedule, true);
  document.addEventListener("close", schedule, true);
  window.addEventListener("resize", schedule);
  host.addEventListener("animationend", schedule);
  host.addEventListener("transitionend", schedule);
  return stop;
}
