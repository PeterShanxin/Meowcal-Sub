import { expect, test } from "@playwright/test";
import { defaultSettings } from "../../src/ui/settings-defaults.ts";
import { subtitleCatalog } from "../subtitle-catalog.ts";
import { openOverlay } from "./overlay-fixture.mjs";

const missingLibrary = "CORE_STDOUT_EOF: Core exited (exit code: 0xc0000135)";

async function missingProgram(
  page,
  screen,
  identifier = "com.meowcal.sub.store",
  uiLanguage = "en",
  checkError = "CORE_NOT_REGISTERED",
) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.addInitScript(
    ({ screen, identifier, catalog, settings, checkError }) => {
      localStorage.setItem("meowcal.setupAcknowledged", "true");
      localStorage.setItem("meowcal.featureTour.findSubtitles.v1", "1");
      window.repairs = [];
      window.__TAURI__ = {
        app: { getIdentifier: async () => identifier },
        event: { listen: async () => () => {}, emit: async () => {} },
        core: {
          async invoke(command) {
            if (command === "get_settings") return settings;
            if (command === "get_ocr_languages") return [];
            if (command === "wizard_existing_engine") return screen === "existing";
            if (
              command === "get_subtitle_languages" &&
              ["install", "start", "check"].includes(screen)
            )
              return catalog;
            if (screen === "check") {
              if (command === "get_engine_status") return { phase: "ready" };
              if (command === "check_repair") throw checkError;
            }
            if (screen === "start") {
              if (command === "get_engine_status") return { phase: "ready" };
              if (command === "get_display_context") return { lastAreas: true };
              if (command === "refresh_engine_status") throw "CORE_EXECUTABLE_MISSING";
              if (command === "fail_translation_preparation") return true;
            }
            if (
              ["get_engine_status", "get_subtitle_languages", "wizard_install_engine"].includes(
                command,
              )
            )
              throw checkError;
            if (["wizard_restore_core", "open_store_repair", "check_repair"].includes(command))
              window.repairs.push(command);
          },
        },
      };
    },
    {
      screen,
      identifier,
      checkError,
      catalog: subtitleCatalog,
      settings: { ...defaultSettings, uiLanguage },
    },
  );
  await page.goto(["home", "settings", "start", "check"].includes(screen) ? "/" : "/wizard.html");
  if (screen === "start") await page.getByRole("button", { name: "Use last areas" }).click();
  if (screen === "install") {
    await page.getByRole("button", { name: "Start", exact: true }).click();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByRole("checkbox", { name: /I agree/ }).check();
    await page.getByRole("button", { name: "Install", exact: true }).click();
  }
  if (screen === "settings" || screen === "check") {
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "Engine", exact: true }).click();
    if (screen === "check") await page.getByRole("button", { name: "Check & Repair" }).click();
  }
}

for (const screen of ["welcome", "install", "existing", "home", "settings", "start"]) {
  test(`Store shows Windows repair immediately on ${screen}`, async ({ page }) => {
    await missingProgram(
      page,
      screen,
      screen === "install" ? "com.meowcal.sub.store.dev" : undefined,
    );
    await expect(page.getByText(/Repair Meowcal Sub in Windows Settings/)).toBeVisible();
    await expect(page.getByRole("button", { name: /^(Check & )?Repair$/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Open Windows Settings" }).click();
    expect(await page.evaluate(() => window.repairs)).toEqual(["open_store_repair"]);
  });
}

for (const [file, error] of [
  ["program", "CORE_NOT_REGISTERED"],
  ["library", missingLibrary],
]) {
  test(`Store points to Windows if a check first finds the missing ${file}`, async ({ page }) => {
    await missingProgram(page, "check", undefined, "en", error);
    const dialog = page.getByRole("dialog", { name: "Check & Repair" });
    await expect(dialog.getByRole("alert")).toHaveText("Repair Meowcal Sub in Windows Settings.");
    await dialog.getByRole("button", { name: "Open Windows Settings" }).click();
    expect(await page.evaluate(() => window.repairs)).toEqual(["open_store_repair"]);
  });
}

test("a direct installation offers a download on Welcome for a missing Core library", async ({
  page,
}) => {
  await missingProgram(page, "welcome", "com.meowcal.sub", "en", missingLibrary);
  await expect(page.getByRole("button", { name: "Download Meowcal Sub" })).toBeVisible();
  await expect(page.getByRole("alert")).toContainText("Reinstall Meowcal Sub.");
  await expect(page.locator(".support-code")).toHaveText("CORE_STDOUT_EOF");
});

async function floatingFailure(page, identifier) {
  await openOverlay(page, undefined, "en", true, false, identifier);
  await page.evaluate(() => {
    window.overlayTest.emit("overlay-preparing", { requestId: "start" });
    window.overlayTest.emit("overlay-preparation-failed", {
      requestId: "start",
      message: "CORE_EXECUTABLE_MISSING",
    });
  });
}

test("Store shows Windows repair on the floating Start error", async ({ page }) => {
  await floatingFailure(page, "com.meowcal.sub.store");
  await expect(page.locator("#island-home")).toHaveText("Open Windows Settings");
  await expect(page.getByText("Repair Meowcal Sub in Windows Settings.")).toBeVisible();
  await page.locator("#island-home").click();
  await page.waitForFunction(() => !!window.overlayTest.pendingExit);
  await page.evaluate(() => window.overlayTest.pendingExit());
  await expect
    .poll(() => page.evaluate(() => window.overlayTest.events))
    .toContainEqual({
      name: "start-recovery-requested",
      payload: "start",
    });
});

test("Store setup names the app to repair in Chinese", async ({ page }) => {
  await missingProgram(page, "welcome", undefined, "zh-CN");
  await expect(page.getByRole("alert")).toContainText(
    "请在 Windows 设置中修复 Meowcal Sub · 妙影。",
  );
  await expect(page.getByRole("button", { name: "打开 Windows 设置" })).toBeVisible();
});

for (const [screen, action] of [
  ["welcome", "Repair"],
  ["install", "Repair"],
  ["existing", "Open app"],
  ["home", "Check & Repair"],
  ["settings", "Check & Repair"],
  ["start", "Check & Repair"],
  ["check", "Download Meowcal Sub"],
]) {
  test(`a direct installation offers ${action} on ${screen}`, async ({ page }) => {
    await missingProgram(page, screen, "com.meowcal.sub");
    if (screen === "existing") await expect(page.getByRole("alert")).toBeVisible();
    await expect(page.getByRole("button", { name: action, exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Open Windows Settings" })).toHaveCount(0);
  });
}

test("a direct installation offers Check & Repair on the floating Start error", async ({
  page,
}) => {
  await floatingFailure(page, "com.meowcal.sub");
  await expect(page.locator("#island-home")).toHaveText("Check & Repair");
});
