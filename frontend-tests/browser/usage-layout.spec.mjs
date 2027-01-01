import { expect, test } from "@playwright/test";
import { button, capture, open, recorded } from "./usage-test-helpers.mjs";

for (const family of ["classic", "sketch", "minimal"]) {
  for (const mode of ["light", "dark"]) {
    for (const language of ["en", "zh-CN"]) {
      for (const compact of [false, true]) {
        const zh = language === "zh-CN";
        const label = [family, mode, language, compact ? "compact" : "default"].join("-");

        test(label + " invitation and its details can be read and used", async ({ page }) => {
          await open(page, { family, mode, language, compact, lastAreas: true });
          const invite = page.locator(".invite-corner");
          const enable = invite.getByRole("button", { name: zh ? "开启" : "Turn on", exact: true });
          await expect(enable).toBeEnabled();
          await expect.poll(async () => (await recorded(page)).invitations).toBe(1);
          await capture(page, label + "-invite");
          await invite.getByRole("button", { name: zh ? "详情" : "Details", exact: true }).click();
          const dialog = page.getByRole("dialog");
          const contents = dialog.locator(".usage-details");
          const bottom = dialog.locator(".usage-retention dd").last();
          await expect(dialog).toBeVisible();
          await expect(dialog).toHaveCSS("white-space", "normal");
          const hidden = await contents.evaluate((box) => ({
            x: box.scrollWidth - box.clientWidth,
            y: box.scrollHeight - box.clientHeight,
          }));
          expect(hidden.x).toBeLessThanOrEqual(1);
          if (zh && !compact) expect(hidden.y).toBeLessThanOrEqual(1);
          await bottom.scrollIntoViewIfNeeded();
          await expect(bottom).toBeInViewport({ ratio: 1 });
          await expect(button(page, zh ? "关闭" : "Close")).toBeInViewport({ ratio: 1 });
          await capture(page, label + "-details");
          await button(page, zh ? "关闭" : "Close").click();
          expect(await recorded(page)).toEqual({ decisions: [], invitations: 1, choice: null });
          await enable.click();
          await expect(invite).toHaveAttribute("data-stage", "thanks");
          expect((await recorded(page)).choice).toBe(true);
        });
      }
    }
  }
}
