import type { AppSettings, CaptureRegion } from "../ui/contracts";
import { placeDefaultSubtitle } from "./subtitle-pin";

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;
declare global {
  interface Window {
    OverlayGeometry: SubtitleGeometry;
  }
}

type SubtitleGeometry = {
  resolveSubtitlePlacement(
    region: CaptureRegion,
    viewportHeight: number,
    measuredHeight: number,
    fontSize: number,
  ): { left: number; top: number; width: number; height: number };
};

export function createSubtitleSpaceNotice(invoke: Invoke, onDisabled: () => void) {
  const notice = document.querySelector<HTMLElement>("#subtitle-space")!;
  const toggle = document.querySelector<HTMLButtonElement>("#subtitle-space-switch")!;
  const error = document.querySelector<HTMLElement>("#subtitle-space-error")!;
  const geometry = window.OverlayGeometry;
  let overlay: AppSettings["overlay"] | undefined;

  toggle.addEventListener("click", async () => {
    toggle.disabled = true;
    error.hidden = true;
    try {
      await invoke("save_settings", {
        overlayEdit: { kind: "screenCaptureVisibility", value: false },
      });
    } catch (failure) {
      console.warn("Could not save capture visibility", failure);
      error.hidden = false;
      return;
    } finally {
      toggle.disabled = false;
    }
    overlay = undefined;
    onDisabled();
  });

  return {
    async load() {
      overlay = undefined;
      error.hidden = true;
      try {
        overlay = (await invoke<AppSettings | null>("get_settings"))?.overlay;
      } catch (failure) {
        console.warn("Could not read capture visibility", failure);
      }
    },
    render(region: CaptureRegion, viewport: { width: number; height: number }, scale: number) {
      if (!overlay?.showInScreenCapture) {
        notice.hidden = true;
        return false;
      }
      const { left, top, width, height } = geometry.resolveSubtitlePlacement(
        region,
        viewport.height,
        0,
        overlay.fontSize,
      );
      notice.hidden =
        placeDefaultSubtitle(
          { x: left, y: top, width, height },
          [region],
          viewport,
          scale,
          false,
        ) !== null;
      return !notice.hidden;
    },
    saving: () => toggle.disabled,
  };
}
