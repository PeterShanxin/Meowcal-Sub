/** Capture and the display notice share the same native click-through state. */
export function createClickThrough() {
  let enabled = true;
  let current: boolean | null = null;

  return {
    reset() {
      current = null;
    },
    async set(ignore: boolean) {
      if (!enabled || current === ignore || window.TauriBridge.isBrowserMode()) return;
      try {
        await window.TauriBridge.invoke("set_overlay_click_through", { ignore });
        current = ignore;
      } catch (error) {
        console.warn("Failed to set overlay click-through:", error);
        enabled = false;
      }
    },
  };
}
