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
      event: {
        listen: async (name, callback) => {
          if (name === "automatic-progress") window.progress = (payload) => callback({ payload });
          return () => {};
        },
        emit: async () => {},
      },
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
            return { phase, acceleration: phase === "ready" ? window.processor : undefined };
          if (command === "automatic_profile") {
            if (args.action === "calibrate") {
              profile.selected = "gpu";
              phase = "ready";
              if (window.failCalibration) throw Error("trial failed");
            }
            if (args.action === "download") {
              if (window.pauseDownload)
                await new Promise((resolve) => (window.finishDownload = resolve));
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

test("the current download message follows the app language without another update", async ({
  page,
}) => {
  await page.evaluate(() => (window.pauseDownload = true));
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Engine", exact: true }).click();
  await page.getByRole("button", { name: /Download acceleration/ }).click();
  await page.evaluate(() => window.progress("Acceleration 1/2: 50%"));
  const toast = page.locator(".toast");
  await expect(toast).toContainText("Acceleration file 1/2: 50%");
  await page.evaluate(() =>
    document.querySelector("meowcal-app").controller.setUiLanguage("zh-CN"),
  );
  await expect(toast).toContainText("加速组件文件 1/2：50%");
  await page.evaluate(() => window.finishDownload());
  await expect(toast).toHaveClass(/error/);
});

test("Engine replaces the measured speed with a persistent download failure and opens repair", async ({
  page,
}) => {
  await page.evaluate(() => (window.processor = "gpu"));
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Engine", exact: true }).click();
  await page.getByRole("button", { name: "Recalibrate" }).click();
  await expect(page.locator(".automatic-settings")).toContainText(
    "Using GPU, about 0.3 seconds per line",
  );
  await page.clock.install();
  await page.getByRole("button", { name: /Download acceleration/ }).click();
  const alert = page.locator(".toast.error[role=alert]");
  await expect(alert).toContainText(
    "Acceleration download failed. The translation engine is stopped.",
  );
  await page.clock.fastForward(5000);
  await expect(page.getByText("Installed, stopped")).toBeVisible();
  await expect(page.locator(".automatic-settings")).not.toContainText("GPU");
  await alert.getByRole("button", { name: "Check & Repair" }).click();
  await expect(page.getByRole("dialog", { name: "Check & Repair" })).toBeVisible();
});

test("a saved GPU choice never overrides the reported CPU or fills in a missing processor", async ({
  page,
}) => {
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Engine", exact: true }).click();
  const row = page.locator(".automatic-settings small");
  const recalibrate = page.getByRole("button", { name: "Recalibrate" });
  await page.evaluate(() => {
    window.processor = "cpu";
    window.failCalibration = true;
  });
  await recalibrate.click();
  const alert = page.locator(".toast.error");
  await expect(alert).toBeVisible();
  await expect(row).toHaveText("Using CPU");
  await expect(alert).toContainText("Calibration failed. Using CPU");
  await page.evaluate(() =>
    document.querySelector("meowcal-app").controller.publish({ running: true }),
  );
  await expect(row).toHaveText("Stop translation to change acceleration settings.");
  await expect(alert).toContainText("Translation is running.");
  await page.evaluate(() => {
    document.querySelector("meowcal-app").controller.publish({ running: false });
    window.processor = undefined;
  });
  await recalibrate.click();
  await expect(recalibrate).toBeEnabled();
  await expect(row).toHaveText("Saved choice: GPU");
  await expect(alert).not.toContainText("Using");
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
      await expect(alert).toContainText("The subtitle area is unavailable.");
      await expect(alert).not.toContainText("download failed");
    } else {
      await expect(alert).toContainText("Acceleration download failed.");
      await expect(alert.getByRole("button", { name: "Stop and repair" })).toBeVisible();
    }
  });
}
