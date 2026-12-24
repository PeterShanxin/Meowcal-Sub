import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem("meowcal.setupAcknowledged", "true");
    localStorage.setItem("meowcal.featureTour.findSubtitles.v1", "1");
    localStorage.setItem("meowcal.featureTour.subtitleAreas.v1", "1");
    const region = { x: 100, y: 180, width: 350, height: 100 };
    const profile = {
      offer: true,
      canDownload: true,
      canCalibrate: true,
      downloadBytes: 10485760,
      selected: "cpu",
    };
    let phase = "ready";
    window.__TAURI__ = {
      app: { getIdentifier: async () => "com.meowcal.sub.dev" },
      event: { listen: async () => () => {}, emit: async () => {} },
      core: {
        async invoke(command, args) {
          if (command === "get_settings") return { autoCheckUpdates: false, findSubtitles: false };
          if (command === "get_ocr_languages") return [];
          if (command === "get_capture_region") return region;
          if (command === "get_display_context")
            return { region, lastAreas: true, multipleDisplays: false };
          if (command === "is_translation_running") return false;
          if (command === "make_engine_ready") phase = "ready";
          if (["get_engine_status", "refresh_engine_status", "make_engine_ready"].includes(command))
            return { phase };
          if (command === "automatic_profile") {
            if (args.action === "calibrate") {
              profile.selected = "gpu";
              phase = "ready";
            }
            if (args.action === "download") {
              phase = "notRunning";
              profile.selected = null;
              throw Error("offline");
            }
            return { ...profile };
          }
          if (command === "wizard_test_translation")
            return { translatedText: "Hello", latencyMs: 312 };
          if (command === "start_translation" && window.failStart)
            throw Error("The display changed.");
          if (command === "check_repair")
            return {
              translation: { state: "healthy" },
              acceleration: { state: "notInstalled" },
              recognition: { state: "healthy" },
            };
        },
      },
    };
  });
  await page.goto("/");
});

test("Engine replaces the measured speed with a persistent download failure and opens repair", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Engine", exact: true }).click();
  await page.getByRole("button", { name: "Recalibrate" }).click();
  await expect(page.locator(".automatic-settings")).toContainText(
    "Using GPU, about 0.3 seconds per line",
  );
  await page.clock.install();
  await page.getByRole("button", { name: /Download acceleration/ }).click();
  const alert = page.locator(".toast.error[role=alert]");
  await expect(alert).toContainText("Acceleration download failed. The engine is stopped.");
  await page.clock.fastForward(5000);
  await expect(page.getByText("Installed, stopped")).toBeVisible();
  await expect(page.locator(".automatic-settings")).not.toContainText("GPU");
  await alert.getByRole("button", { name: "Check & Repair" }).click();
  await expect(page.getByRole("dialog", { name: "Check & Repair" })).toBeVisible();
});

for (const failStart of [false, true]) {
  test(`first-start download failure preserves the ${failStart ? "Start error" : "repair action"}`, async ({
    page,
  }) => {
    await page.evaluate((value) => (window.failStart = value), failStart);
    await page.getByRole("button", { name: "Use last areas" }).click();
    await page.getByRole("button", { name: "Download and translate" }).click();
    const alert = page.locator(".toast.error");
    if (failStart) {
      await expect(alert).toContainText("The display changed.");
      await expect(alert).not.toContainText("download failed");
    } else {
      await expect(alert).toContainText("Acceleration download failed.");
      await expect(alert.getByRole("button", { name: "Stop and repair" })).toBeVisible();
    }
  });
}
