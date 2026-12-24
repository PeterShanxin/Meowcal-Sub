import { expect, test } from "@playwright/test";
import { subtitleCatalog } from "../subtitle-catalog.ts";
import { defaultSettings } from "../../src/ui/settings-defaults.ts";

test.beforeEach(async ({ page }) => {
  await page.route("**/api/settings", (route) => route.fulfill({ json: defaultSettings }));
  await page.route("**/api/subtitle-languages", (route) =>
    route.fulfill({ json: subtitleCatalog }),
  );
  await page.route("**/api/ocr/languages", (route) => route.fulfill({ json: ["en-US"] }));
  await page.route("**/api/engine/{status,refresh}", (route) =>
    route.fulfill({ json: { phase: "ready" } }),
  );
  await page.goto("/");
  await expect(page.locator(".language-source")).toBeEnabled();
});

async function show(page, section, patch = {}) {
  await page.evaluate(
    ({ section, patch }) => {
      const app = document.querySelector("meowcal-app");
      const bridge = window.TauriBridge;
      const invoke = bridge.invoke.bind(bridge);
      bridge.invoke = async (method, args) => {
        if (method === "get_recognition_packs")
          return {
            packs: [
              { id: "eslav", tags: ["ru"], size: 1000000, license: "Apache-2.0", installed: false },
              { id: "korean", tags: ["ko"], size: 1000000, license: "Apache-2.0", installed: true },
            ],
          };
        return invoke(method, args);
      };
      app.settingsSection = section;
      app.controller.publish({
        screen: section ? "settings" : "home",
        automatic: { canDownload: true, canCalibrate: true, downloadBytes: 1048576 },
        lastAreas: true,
        ...patch,
      });
    },
    { section, patch },
  );
}

async function explained(control, reason) {
  await expect(control).toBeDisabled();
  await expect(control).toHaveAccessibleDescription(reason);
  await expect(control).toHaveAttribute("aria-describedby", /.+/);
  const id = await control.getAttribute("aria-describedby");
  const line = control.page().locator("#" + id);
  await expect(line).toBeVisible();
  await expect(line).toHaveText(reason);
}

for (const [label, reason] of [
  ["Recalibrate", /Stop translation/],
  ["Download acceleration (1 MiB)", /Stop translation/],
  ["Check & Repair", /Stop translation/],
  ["Install", /Stop translation/],
  ["Remove", /Stop translation/],
]) {
  test(label + " explains the running session", async ({ page }) => {
    await show(page, "engine", { running: true });
    await explained(page.getByRole("button", { name: label, exact: true }), reason);
  });
}

test("Test explains engine preparation", async ({ page }) => {
  await show(page, "engine", { engine: { phase: "preparing" } });
  await explained(page.locator(".engine-test"), /engine.*ready/);
});

test("a pack download explains the other disabled pack", async ({ page }) => {
  await show(page, "engine");
  await page.getByRole("button", { name: "Install", exact: true }).waitFor();
  await page.evaluate(() =>
    window.TauriBridge.event.emit("recognition-pack", { id: "eslav", state: "started" }),
  );
  await explained(page.getByRole("button", { name: "Remove", exact: true }), /download/);
  await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeEnabled();
});

test("the area limit explains how to enable it", async ({ page }) => {
  await show(page, "translation");
  const limit = page.locator("[data-setting=find-subtitles] button.choice-trigger");
  await explained(limit, /Turn on Find subtitles automatically/);
  await page.locator("[data-setting=find-subtitles] input").check();
  await expect(limit).toBeEnabled();
  await expect(limit).toHaveAccessibleDescription("");
});

for (const side of ["source", "target", "swap"]) {
  test(side + " explains the language lock", async ({ page }) => {
    await show(page, null, { running: true });
    await explained(page.locator(".language-" + side), /Stop translation to change languages/);
  });
}

for (const selector of [".home-action", ".home-last-action"]) {
  test(selector + " explains calibration", async ({ page }) => {
    await show(page, null, { busy: "saving", notice: "Checking translation performance…" });
    await explained(page.locator(selector), /Checking translation performance/);
  });
}

test("the reader offer explains a pending download", async ({ page }) => {
  await show(page, null, {
    running: true,
    busy: "saving",
    notice: "Downloading subtitle reader…",
    settings: { ...defaultSettings, sourceLanguage: "ko" },
    readerSession: {
      sourceLanguage: "ko",
      profile: "automatic",
      reader: "windows",
      reason: "packMissing",
    },
  });
  await explained(
    page.getByRole("button", { name: /Install reader/ }),
    /Downloading subtitle reader/,
  );
});
