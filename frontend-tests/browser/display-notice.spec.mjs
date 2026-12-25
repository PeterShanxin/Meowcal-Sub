import { expect, test } from "@playwright/test";
import { subtitleCatalog } from "../subtitle-catalog.ts";

test("Home explains a screen change in Chinese and waits for a new selection", async ({ page }) => {
  await page.addInitScript((catalog) => {
    const listeners = new Map();
    localStorage.setItem("meowcal.setupAcknowledged", "true");
    localStorage.setItem("meowcal.featureTour.findSubtitles.v1", "1");
    localStorage.setItem("meowcal.featureTour.subtitleAreas.v1", "1");
    window.starts = 0;
    window.__TAURI__ = {
      app: { getIdentifier: async () => "com.meowcal.sub.dev" },
      core: {
        async invoke(command, args) {
          if (command === "get_settings")
            return { uiLanguage: "zh-CN", autoCheckUpdates: false, findSubtitles: true };
          if (command === "is_translation_running") return true;
          if (command === "get_subtitle_languages") return catalog;
          if (command === "get_ocr_languages") return [];
          if (["get_engine_status", "refresh_engine_status", "make_engine_ready"].includes(command))
            return { phase: "ready" };
          if (command === "request_area_selection")
            return new Promise((resolve) => {
              window.selection = args;
              window.confirmArea = () =>
                resolve({
                  requestId: args.requestId,
                  startTranslation: true,
                  region: { x: 100, y: 180, width: 350, height: 100 },
                });
            });
          if (command === "start_translation") window.starts++;
        },
      },
      event: {
        async listen(name, callback) {
          if (!listeners.has(name)) listeners.set(name, []);
          listeners.get(name).push(callback);
          return () => {};
        },
        async emit(name, payload) {
          for (const listener of listeners.get(name) ?? []) listener({ payload });
        },
      },
    };
  }, subtitleCatalog);
  await page.goto("/");
  await expect(page.getByRole("button", { name: "停止翻译", exact: true })).toBeEnabled();
  await page.evaluate(() =>
    window.TauriBridge.event.emit(
      "display-invalidated",
      "The display changed. Select the subtitle area again.",
    ),
  );
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("显示器已变更，请重新选择字幕区域。");
  await page.evaluate(() =>
    window.TauriBridge.event.emit("capture-status", {
      isError: true,
      faultCode: "DISPLAY_CHANGED",
      message: "Capture monitor disconnected",
    }),
  );
  await expect(alert).toContainText("DISPLAY_CHANGED");
  await expect(alert).toContainText("显示器已变更，请重新选择字幕区域。");
  await page.evaluate(() => window.TauriBridge.event.emit("ui-language-changed", "en"));
  await expect(alert).toContainText("The display changed. Select the subtitle area again.");
  const monitor = {
    deviceId: "remaining",
    bounds: { x: -1920, y: 0, width: 1920, height: 1080 },
    scaleFactor: 1.5,
  };
  await page.evaluate(
    (target) => window.TauriBridge.event.emit("display-reselect", target),
    monitor,
  );
  await expect.poll(() => page.evaluate(() => window.selection?.shortcutMonitor)).toEqual(monitor);
  expect(await page.evaluate(() => window.starts)).toBe(0);
  await page.evaluate(() => window.confirmArea());
  await expect(page.getByRole("button", { name: "Stop translation", exact: true })).toBeEnabled();
  expect(await page.evaluate(() => window.starts)).toBe(1);
});
