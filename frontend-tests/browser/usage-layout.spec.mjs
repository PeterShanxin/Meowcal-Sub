import { expect, test } from "@playwright/test";
import { button, capture, open } from "./usage-test-helpers.mjs";

for (const family of ["classic", "sketch", "minimal"]) {
  for (const mode of ["light", "dark"]) {
    for (const language of ["en", "zh-CN"]) {
      const zh = language === "zh-CN";
      const compact = mode === "dark";
      const label = [family, mode, language].join("-");
      const options = { family, mode, language, compact, lastAreas: true };

      test(label + " new notice fits the supported window", async ({ page }) => {
        await open(page, options);
        const note = page.locator(".usage-notice");
        await expect(note).toBeInViewport({ ratio: 1 });
        await expect(note.locator(".usage-notice-copy")).toBeInViewport({ ratio: 1 });
        await expect(button(page, zh ? "去设置" : "Go to Settings")).toBeEnabled();
        await expect.poll(() => page.evaluate(() => window.usageTest.noticeReceipts)).toBe(1);
        await capture(page, label + "-notice");
      });

      test(label + " legacy details fit the supported window", async ({ page }) => {
        await open(page, { ...options, optedOut: true, legacyReinvite: true });
        const invite = page.locator(".invite-corner");
        const enable = invite.getByRole("button", { name: zh ? "开启" : "Turn on", exact: true });
        await expect(enable).toBeEnabled();
        expect(await page.evaluate(() => window.usageTest.enabled)).toBe(false);
        await invite.getByRole("button", { name: zh ? "详情" : "Details", exact: true }).click();
        const dialog = page.getByRole("dialog");
        const contents = dialog.locator(".usage-details");
        const bottom = dialog.locator(".usage-retention dd").last();
        await expect(dialog).toBeVisible();
        await expect(dialog).toHaveCSS("white-space", "normal");
        await expect(dialog.locator("details, pre")).toHaveCount(0);
        await expect(dialog.locator(".usage-retention dt")).toHaveCount(4);
        const dimensions = await contents.evaluate((box) => ({
          width: box.clientWidth,
          contentWidth: box.scrollWidth,
          height: box.clientHeight,
          contentHeight: box.scrollHeight,
        }));
        expect(dimensions.contentWidth).toBeLessThanOrEqual(dimensions.width + 1);
        console.log(label, "details scroll dimensions:", JSON.stringify(dimensions));
        await capture(page, label + "-details-top");
        await bottom.scrollIntoViewIfNeeded();
        await expect(bottom).toBeInViewport({ ratio: 1 });
        await expect(button(page, zh ? "关闭" : "Close")).toBeInViewport({ ratio: 1 });
        await capture(page, label + "-details-bottom");
        await button(page, zh ? "关闭" : "Close").click();
        expect(await page.evaluate(() => window.usageTest.enabled)).toBe(false);
        expect(await page.evaluate(() => window.usageTest.decisions)).toEqual([]);
      });
    }
  }
}
