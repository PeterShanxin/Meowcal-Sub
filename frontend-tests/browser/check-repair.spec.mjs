import { expect, test } from "@playwright/test";

test("repair checks locally, offers only needed downloads and retries a failed transfer", async ({
  page,
}) => {
  await page.goto("/");
  await page.waitForFunction(() => document.querySelector("meowcal-app")?.snapshot.busy === "idle");
  await page.evaluate(() => {
    const bridge = window.TauriBridge;
    const invoke = bridge.invoke.bind(bridge);
    bridge.isBrowserMode = () => false;
    window.repairRequests = [];
    bridge.invoke = (method, params) => {
      if (method !== "check_repair") return invoke(method, params);
      window.repairRequests.push(params.allowDownload);
      const states = ["needsDownload", "failed", "restored"];
      return Promise.resolve({
        translation: { state: states[window.repairRequests.length - 1] },
        acceleration: { state: "notInstalled" },
        recognition: { state: "healthy" },
      });
    };
  });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Check & Repair", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Check & Repair" });
  await expect(dialog).toContainText("Download needed");
  expect(await page.evaluate(() => window.repairRequests)).toEqual([false]);
  await dialog.getByRole("button", { name: "Download needed files" }).click();
  await expect(dialog).toContainText("Check failed");
  await expect(
    dialog.locator("dt").filter({ hasText: "Text recognition" }).locator(".."),
  ).toContainText("Ready");
  await dialog.getByRole("button", { name: "Retry download" }).click();
  await expect(dialog).toContainText("Repaired");
  expect(await page.evaluate(() => window.repairRequests)).toEqual([false, true, true]);
});
