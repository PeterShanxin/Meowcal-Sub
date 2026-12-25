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
        if (method === "remove_recognition_pack") return new Promise(() => {});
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
    const button = page.getByRole("button", { name: label, exact: true });
    await explained(button, reason);
    if (label === "Install" || label === "Remove") {
      const packs = page.locator("meowcal-recognition-packs");
      await expect(packs.getByText(reason)).toHaveCount(1);
      await expect(packs.locator(".list-row").first()).toContainText(reason);
      await expect(button).toHaveAttribute("aria-describedby", "pack-reason");
      await expect(packs.getByText(/Available · .* MB · Apache-2.0/)).toBeVisible();
      await expect(packs.getByText(/Installed · .* MB · Apache-2.0/)).toBeVisible();
    }
  });
}

test("the engine state explains why Test waits", async ({ page }) => {
  await show(page, "engine", { engine: { phase: "preparing" } });
  await explained(page.locator(".engine-test"), /Preparing/);
});

test("a pack download explains the other disabled pack", async ({ page }) => {
  await show(page, "engine");
  await page.getByRole("button", { name: "Install", exact: true }).waitFor();
  await page.evaluate(() =>
    window.TauriBridge.event.emit("recognition-pack", { id: "eslav", state: "started" }),
  );
  await explained(page.getByRole("button", { name: "Remove", exact: true }), /download/);
  const packs = page.locator("meowcal-recognition-packs");
  await expect(packs.locator(".list-row").first()).toContainText(/download/);
  await expect(packs.getByRole("progressbar")).toBeVisible();
  await expect(packs.getByText(/Installed · .* MB · Apache-2.0/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Cancel", exact: true })).toBeEnabled();
  await page.evaluate(() =>
    window.TauriBridge.event.emit("recognition-pack", { id: "eslav", state: "cancelled" }),
  );
  await expect(packs.locator(".list-row").first()).toContainText("Built in");
  await expect(packs.getByRole("button", { name: "Remove" })).toBeEnabled();
});

test("removal keeps progress in its own row and explains both buttons once", async ({ page }) => {
  await show(page, "engine");
  const packs = page.locator("meowcal-recognition-packs");
  await packs.getByRole("button", { name: "Remove" }).click();
  await expect(packs.getByText(/Removing… · 1.0 MB · Apache-2.0/)).toBeVisible();
  await expect(packs.locator(".list-row").first()).toContainText(/removal/);
  for (const name of ["Install", "Remove"]) {
    await explained(packs.getByRole("button", { name }), /removal/);
  }
});

test("the area limit explains how to enable it", async ({ page }) => {
  await show(page, "translation");
  const limit = page.locator("[data-setting=find-subtitles] button.choice-trigger");
  await explained(limit, /Turn on Find subtitles automatically/);
  await page.getByRole("switch", { name: /^Find subtitles automatically/ }).check();
  await expect(limit).toBeEnabled();
  await expect(limit).toHaveAccessibleDescription("");
});

test("alerts about moved subtitles step aside for automatic finding", async ({ page }) => {
  await show(page, "translation");
  const alerts = page.getByRole("switch", { name: /^Moved subtitle alerts/ });
  await expect(alerts).toBeEnabled();
  await expect(alerts).toBeChecked();
  await page.getByRole("switch", { name: /^Find subtitles automatically/ }).check();
  await expect(alerts).toBeDisabled();
  await expect(alerts).toHaveAccessibleName(/Not needed while Find subtitles automatically is on/);
});

for (const side of ["source", "target", "swap"]) {
  test(side + " explains the language lock", async ({ page }) => {
    await show(page, null, { running: true });
    await explained(page.locator(".language-" + side), /language pair on the translation island/);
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

test("a running download still explains the engine page after a page change", async ({ page }) => {
  await show(page, null, { busy: "saving", notice: "Downloading subtitle reader…" });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Engine", exact: true }).click();
  await explained(page.locator(".engine-test"), /Downloading subtitle reader/);
});
