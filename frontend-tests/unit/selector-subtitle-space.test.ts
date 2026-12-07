import { afterEach, expect, it, vi } from "vitest";
import { createSubtitleSpaceNotice } from "../../src/scripts/selector-subtitle-space";

afterEach(() => vi.unstubAllGlobals());

it("offers a persistent switch only when the plate has no room and retries a failed save", async () => {
  const notice = { hidden: true };
  const error = { hidden: true };
  let click!: () => Promise<void>;
  const toggle = {
    disabled: false,
    addEventListener(_event: string, handler: typeof click) {
      click = handler;
    },
  };
  const nodes = {
    "#subtitle-space": notice,
    "#subtitle-space-switch": toggle,
    "#subtitle-space-error": error,
  };
  vi.stubGlobal("document", { querySelector: (id: keyof typeof nodes) => nodes[id] });
  vi.stubGlobal("window", {
    OverlayGeometry: {
      resolveSubtitlePlacement: (r: { x: number; y: number; height: number; width: number }) => ({
        left: r.x,
        top: r.y + r.height + 10,
        width: r.width,
        height: 90,
      }),
    },
  });
  const invoke = vi
    .fn()
    .mockResolvedValueOnce({ overlay: { showInScreenCapture: true, fontSize: 28 } })
    .mockRejectedValueOnce(new Error("could not save"))
    .mockResolvedValueOnce(undefined);
  const disabled = vi.fn();
  const view = createSubtitleSpaceNotice(invoke, disabled);
  const viewport = { width: 1280, height: 720 };
  const big = { x: 8, y: 8, width: 1264, height: 704 };
  const small = { x: 80, y: 370, width: 900, height: 70 };
  await view.load();
  expect(view.render(big, viewport, 1.25)).toBe(true);
  expect(view.render(small, viewport, 1.25)).toBe(false);
  view.render(big, viewport, 1.25);

  const write = click();
  expect(view.saving()).toBe(true);
  await write;
  expect(error.hidden).toBe(false);
  expect(disabled).not.toHaveBeenCalled();
  expect(view.render(big, viewport, 1.25)).toBe(true);

  await click();
  expect(invoke).toHaveBeenLastCalledWith("save_settings", {
    overlayEdit: { kind: "screenCaptureVisibility", value: false },
  });
  expect(disabled).toHaveBeenCalledOnce();
  expect(view.render(big, viewport, 1.25)).toBe(false);
});
