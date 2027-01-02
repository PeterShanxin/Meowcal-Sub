import { expect, test } from "@playwright/test";
import { button, capture, open, openPrivacy, recorded, statusRead } from "./usage-test-helpers.mjs";

for (const language of ["en", "zh-CN"]) {
  const zh = language === "zh-CN";
  const name = zh
    ? "帮助改进妙影的功能和性能"
    : "Help improve Meowcal Sub’s features and performance";

  test(language + " Privacy turns sharing on and off and explains it", async ({ page }) => {
    await open(page, { language, seen: true });
    await openPrivacy(page, zh);
    const toggle = page.getByRole("switch", { name });
    await expect(toggle).not.toBeChecked();
    await expect(page.locator("#usage-exclusions")).toContainText(
      zh ? "账号或设备编号" : "account or device IDs",
    );
    await expect(button(page, zh ? "统计详情" : "Usage details")).toBeInViewport();
    await capture(page, language + "-privacy");
    await button(page, zh ? "统计详情" : "Usage details").click();
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByText(zh ? "只发送下面这些数据" : "Only the data below is sent"),
    ).toBeVisible();
    await expect(dialog.locator(".usage-category")).toContainText(
      zh ? "会话次数、语言组合" : "Session count, language pair",
    );
    await expect(dialog.locator(".usage-category")).toContainText(
      zh ? "活跃设备" : "Active devices",
    );
    await expect(dialog.locator(".usage-retention")).toContainText(
      zh ? "汇总数字长期保留" : "Totals long term",
    );
    await expect(dialog.locator(".usage-category dt")).toHaveCount(6);
    for (const text of zh ? ["字幕句数", "主题和来源"] : ["Subtitle lines", "theme and how"])
      await expect(dialog.locator(".usage-category")).toContainText(text);
    await expect(dialog.locator(".usage-retention dt")).toHaveCount(5);
    await expect(dialog.locator("details, pre")).toHaveCount(0);
    await capture(page, language + "-details");
    await button(page, zh ? "关闭" : "Close").click();
    await toggle.check();
    await toggle.uncheck();
    expect((await recorded(page)).decisions).toEqual([true, false]);
  });

  test(language + " sharing from an earlier version stays on as it was", async ({ page }) => {
    await open(page, { language, earlier: "on" });
    await statusRead(page);
    await expect(page.locator(".invite-corner")).toHaveCount(0);
    await openPrivacy(page, zh);
    await expect(page.getByRole("switch", { name })).toBeChecked();
    await expect(page.locator("#usage-disclosure")).toContainText(
      zh ? "分享语言、耗时等统计" : "Share language and timing stats.",
    );
    await button(page, zh ? "统计详情" : "Usage details").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.locator(".usage-category dt")).toHaveCount(4);
    await expect(dialog).not.toContainText(zh ? "活跃设备" : "Active devices");
    await expect(dialog).toContainText(zh ? "13 个月" : "13 months");
    expect(await recorded(page)).toEqual({ decisions: [], invitations: 0, choice: true });
  });

  test(
    language + " sharing from 0.20.1 covers lines and the theme once turned on again in Settings",
    async ({ page }) => {
      await open(page, { language, earlier: "counts", seen: true });
      await openPrivacy(page, zh);
      const toggle = page.getByRole("switch", { name });
      const disclosure = page.locator("#usage-disclosure");
      const rows = page.locator(".usage-category dt");
      await expect(toggle).toBeChecked();
      await expect(disclosure).not.toContainText(zh ? "主题" : "theme");
      await expect(rows).toHaveCount(5);
      await toggle.uncheck();
      await expect(rows).toHaveCount(6);
      await toggle.check();
      await expect(disclosure).toContainText(zh ? "主题" : "theme");
      await expect(rows).toHaveCount(6);
    },
  );
}

test("Home names its theme once, and again after a change", async ({ page }) => {
  await open(page, { seen: true });
  const themes = () => page.evaluate(() => window.usageTest.themes);
  await expect.poll(themes).toEqual([{ family: "sketch", origin: "default" }]);
  await page.evaluate(() => {
    const { controller } = document.querySelector("meowcal-app");
    const { settings } = controller.current();
    const appearance = { ...settings.appearance, family: "minimal", origin: "chosen" };
    controller.publish({ settings: { ...settings, appearance } });
  });
  await expect.poll(themes).toEqual([
    { family: "sketch", origin: "default" },
    { family: "minimal", origin: "chosen" },
  ]);
});

test("a gated build does not ask and keeps usage details available", async ({ page }) => {
  await open(page, { available: false });
  await statusRead(page);
  await expect(page.locator(".invite-corner")).toHaveCount(0);
  await openPrivacy(page);
  await expect(page.getByRole("switch")).toBeDisabled();
  await expect(page.locator("meowcal-usage")).toContainText("No usage statistics are sent");
  await button(page, "Usage details").click();
  await expect(page.getByRole("dialog")).toContainText("Only the data below is sent");
  expect(await recorded(page)).toEqual({ decisions: [], invitations: 0, choice: null });
});

test("failed consent writes restore the switch", async ({ page }) => {
  await open(page, { earlier: "on" });
  await openPrivacy(page);
  const toggle = page.getByRole("switch");
  await expect(toggle).toBeChecked();
  await page.evaluate(() => (window.usageTest.fail = true));
  await toggle.click();
  await expect(page.getByRole("alert")).toContainText("Couldn’t save");
  await expect(toggle).toBeChecked();
});
