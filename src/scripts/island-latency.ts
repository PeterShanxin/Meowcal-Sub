import { t } from "../i18n/index";

type Timed = { latency?: number; seconds?: number; acceleration?: string };

// Repositioning and cursor polling must not repeat a live-region announcement.
function setText(element: HTMLElement, value: string) {
  if (element.textContent !== value) element.textContent = value;
}

/** Paint the island's timer, or the recent latency and the backend it ran on. */
export function paintLatency(time: HTMLElement, backend: HTMLElement, view: Timed) {
  time.hidden = view.latency === undefined && view.seconds === undefined;
  setText(
    time,
    time.hidden
      ? ""
      : view.latency === undefined
        ? t("overlay.seconds", { seconds: view.seconds ?? 0 })
        : t("overlay.latencySeconds", { seconds: (view.latency / 1000).toFixed(1) }),
  );
  backend.hidden = view.latency === undefined || !view.acceleration;
  setText(backend, backend.hidden ? "" : t(`overlay.backend.${view.acceleration}`));
  time.setAttribute("role", view.latency === undefined ? "timer" : "img");
  if (view.latency !== undefined) {
    time.dataset.islandTooltip = t("overlay.recentLatency");
    const label = `${time.dataset.islandTooltip}, ${time.textContent}`;
    time.setAttribute("aria-label", backend.hidden ? label : `${backend.textContent}, ${label}`);
  } else {
    delete time.dataset.islandTooltip;
    time.removeAttribute("aria-label");
  }
}
