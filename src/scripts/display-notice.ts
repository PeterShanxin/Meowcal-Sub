import type { ShortcutMonitor } from "../ui/shortcut-controller";

const NOTICE_MS = 10_000;
const RETRY_MS = 250;
const MAX_ATTEMPTS = 12;

/** Only a hide from a live session can be followed by a display notice. */
export async function setupDisplayNotice(
  watch: (poll?: () => Promise<void>) => void,
  cursorPosition: () => Promise<{ x: number; y: number }>,
  clickThrough: (ignore: boolean) => Promise<void>,
) {
  const notice = document.querySelector<HTMLElement>("#display-notice")!;
  const select = notice.querySelector("button")!;
  const dismiss = notice.querySelector<HTMLButtonElement>(".dismiss")!;
  const bridge = window.TauriBridge;
  let generation = 0;
  let stopped: number | undefined;
  let active: number | undefined;
  let monitor: ShortcutMonitor | undefined;
  let timer: number | undefined;

  function reset() {
    window.clearTimeout(timer);
    if (monitor) watch();
    active = monitor = undefined;
    notice.hidden = true;
  }

  async function close(reselect = false) {
    const sessionId = active;
    if (!sessionId) return;
    const target = monitor;
    const closing = generation;
    reset();
    try {
      await bridge.invoke("set_display_notice", { sessionId, visible: false });
      if (reselect && target && closing === generation)
        await bridge.event.emit("display-reselect", target);
    } catch (error) {
      console.warn("Could not dismiss display notice", error);
    }
  }

  async function show(sessionId: number, attempt = 1) {
    try {
      const target = await bridge.invoke<ShortcutMonitor | null>("set_display_notice", {
        sessionId,
        visible: true,
      });
      if (active !== sessionId) return;
      if (!target) {
        if (attempt === MAX_ATTEMPTS) return void close();
        timer = window.setTimeout(() => void show(sessionId, attempt + 1), RETRY_MS);
        return;
      }
      monitor = target;
      select.disabled = false;
      watch(async () => {
        const cursor = await cursorPosition();
        if (active !== sessionId) return;
        const { bounds, scaleFactor } = target;
        const hit = document.elementFromPoint(
          (cursor.x - bounds.x) / scaleFactor,
          (cursor.y - bounds.y) / scaleFactor,
        );
        await clickThrough(!notice.contains(hit));
      });
      timer = window.setTimeout(() => void close(), NOTICE_MS);
    } catch (error) {
      if (active === sessionId) reset();
      console.warn("Could not show display notice", error);
    }
  }

  select.onclick = () => void close(true);
  dismiss.onclick = () => void close();
  // Hiding the overlay gives the player the keyboard, and a browser leaves full
  // screen when it sees Escape released.
  window.addEventListener("keyup", (event) => {
    if (event.key === "Escape" && active) void close();
  });
  await bridge.event.listen("display-invalidated", () => {
    if (!stopped) return;
    active = stopped;
    stopped = undefined;
    select.disabled = true;
    document.body.classList.add("display-stopped");
    notice.hidden = false;
    void show(active);
  });
  return {
    visibility(sessionId?: number) {
      generation++;
      reset();
      document.body.classList.remove("display-stopped");
      stopped = sessionId;
    },
    dismiss() {
      if (!active) return false;
      void close();
      return true;
    },
  };
}
