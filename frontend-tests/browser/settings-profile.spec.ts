import { expect, test } from "@playwright/test";
import { defaultSettings } from "../../src/ui/settings-defaults";

test("a profile sets the advanced recognition choices, and a manual change is custom", async ({
  page,
}) => {
  let stored = structuredClone(defaultSettings);
  await page.route("**/api/ocr/languages", (route) => route.fulfill({ json: ["en-US"] }));
  await page.route("**/api/engine/status", (route) => route.fulfill({ json: { phase: "ready" } }));
  await page.route("**/api/settings", (route) => {
    if (route.request().method() === "POST") stored = route.request().postDataJSON();
    return route.fulfill({ json: stored });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Translation", exact: true }).click();

  const profile = page.getByRole("combobox", { name: /^Profile/ });
  await expect(profile).toHaveValue("automatic");
  await expect(
    page.getByRole("img", { name: /Automatic uses the Korean reader pack when installed/ }),
  ).toBeVisible();

  await profile.selectOption("compatibility");
  await page.getByText("Advanced", { exact: true }).click();
  await expect(page.getByRole("combobox", { name: /^Text recognition/ })).toHaveValue("windows");
  await expect(page.getByRole("switch", { name: /^Run the engine on CPU only/ })).toBeChecked();
  await expect(page.getByRole("combobox", { name: /^Recognition quality/ })).toBeVisible();

  await page.getByRole("combobox", { name: /^Text recognition/ }).selectOption("ppOcrV6");
  await expect(profile).toHaveValue("custom");
  await expect(page.getByRole("combobox", { name: /^Recognition quality/ })).toHaveCount(0);
  await expect.poll(() => stored.translation.ocr.engine).toBe("ppOcrV6");
  expect(stored.translation.localEngine.cpuOnly).toBe(true);

  await profile.selectOption("automatic");
  await expect.poll(() => stored.translation.localEngine.cpuOnly).toBe(false);
  await expect(profile).toHaveValue("automatic");
  await expect(page.getByRole("switch", { name: /^Run the engine on CPU only/ })).not.toBeChecked();
});

test.describe("GPU text detection", () => {
  test.use({ hasTouch: true, viewport: { width: 546, height: 422 } });

  test("starts off, explains the cost and saves only the OCR choice", async ({ page }) => {
    let stored = structuredClone(defaultSettings);
    Reflect.deleteProperty(stored.translation.ocr, "gpuDetection");
    await page.route("**/api/ocr/languages", (r) => r.fulfill({ json: ["en-US"] }));
    await page.route("**/api/engine/status", (r) => r.fulfill({ json: { phase: "ready" } }));
    await page.route("**/api/settings", (route) => {
      if (route.request().method() === "POST") stored = route.request().postDataJSON();
      return route.fulfill({ json: stored });
    });
    async function openAdvanced() {
      await page.goto("/");
      await page.getByRole("button", { name: "Settings", exact: true }).click();
      await page.getByRole("button", { name: "Translation", exact: true }).click();
      await page.getByText("Advanced", { exact: true }).click();
    }
    await openAdvanced();
    const control = page.getByRole("switch", { name: "GPU acceleration for OCR" });
    const help = page.getByRole("button", { name: "About GPU acceleration for OCR" });
    const tip = page.getByRole("tooltip");
    await expect(control).not.toBeChecked();
    await expect(control).toHaveAccessibleDescription(/RAM and video memory/);
    await help.hover();
    await expect(tip).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    await expect(tip).toBeHidden();
    await page.mouse.move(0, 0);
    await help.tap();
    await expect(tip).toContainText("CPU");
    await expect(control).not.toBeChecked();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Tab");
    await expect(control).toBeFocused();
    await expect(tip).toBeVisible();
    await page.keyboard.press("Space");
    await expect.poll(() => stored.translation.ocr.gpuDetection).toBe(true);
    expect(stored.translation.localEngine).toEqual(defaultSettings.translation.localEngine);
    await openAdvanced();
    await expect(control).toBeChecked();
    await control.click();
    await expect.poll(() => stored.translation.ocr.gpuDetection).toBe(false);
  });
});
