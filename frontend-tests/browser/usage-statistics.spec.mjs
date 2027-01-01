import { expect, test } from "@playwright/test";
import { body, button, capture, open } from "./usage-test-helpers.mjs";

for (const language of ["en", "zh-CN"]) {
  const zh = language === "zh-CN";
  const name = zh ? "帮助改进妙影的功能和性能" : "Help improve Meowcal Sub’s features and performance";
  test(language + " Home notification can dismiss or open Privacy", async ({ page }) => {
    await open(page, { language });
    const card = page.locator(".usage-notice");
    await expect(card).toBeVisible();
    await expect(card).toBeInViewport({ ratio: 1 });
    await expect(card.getByRole("button")).toHaveCount(2);
    await expect(card).toContainText(
      zh ? "不含字幕、译文或截图" : "No subtitles, translations or screenshots",
    );
    await capture(page, language + "-home");
    await button(page, zh ? "知道了" : "Got it").click();
    await expect(card).toHaveCount(0);
    expect(await page.evaluate(() => window.usageTest.decisions)).toEqual([]);
    await button(page, zh ? "设置" : "Settings").click();
    await button(page, zh ? "隐私" : "Privacy").click();
    const toggle = page.getByRole("switch", { name });
    await expect(toggle).toBeChecked();
    await expect(page.locator("#usage-exclusions")).toContainText(
      zh ? "账号或设备编号" : "account or device IDs",
    );
    const privacy = await page.locator("#usage-exclusions").boundingBox();
    const details = await button(page, zh ? "统计详情" : "Usage details").boundingBox();
    const disclosure = await page.locator("#usage-disclosure").boundingBox();
    expect(privacy.y).toBeGreaterThan(disclosure.y);
    expect(privacy.height).toBeGreaterThan(0);
    expect(disclosure.height).toBeGreaterThan(0);
    expect(details.height).toBeGreaterThan(0);
    await expect(button(page, zh ? "统计详情" : "Usage details")).toBeInViewport();
    await capture(page, language + "-privacy");
    await button(page, zh ? "统计详情" : "Usage details").click();
    const dialog = page.getByRole("dialog");
    await expect(
      dialog.getByText(zh ? "只发送下面这些数据" : "Only the data below is sent"),
    ).toBeVisible();
    await expect(dialog.locator(".usage-category-list")).toContainText(
      zh ? "不带设备编号" : "No device identifier",
    );
    await expect(dialog.locator(".usage-retention")).toContainText(
      zh ? "长期保留汇总数字" : "keeps aggregate totals long term",
    );
    await expect(dialog.locator("pre")).not.toBeVisible();
    await capture(page, language + "-details");
    const raw = dialog.locator(".usage-raw");
    await raw.locator("summary").click();
    await expect(raw).toHaveAttribute("open", "");
    await expect(dialog.locator("pre")).toBeVisible();
    await expect(dialog.locator("pre")).toHaveText(body);
    await capture(page, language + "-details-expanded");
    await button(page, zh ? "关闭" : "Close").click();
    await toggle.uncheck();
    await button(page, zh ? "统计详情" : "Usage details").click();
    await expect(dialog.locator(".usage-raw")).not.toHaveAttribute("open", "");
    await expect(dialog.locator("pre")).toHaveCount(0);
    await button(page, zh ? "关闭" : "Close").click();
    expect(await page.evaluate(() => window.usageTest.decisions)).toEqual([false]);
  });

  test(language + " setup is a concise notice without a switch", async ({ page }) => {
    await open(page, { setup: true, language });
    const note = page.locator(".usage-setup-notice");
    await expect(note).toBeVisible();
    await expect(note).toContainText(
      zh ? "不含字幕、译文或截图" : "No subtitles, translations or screenshots",
    );
    await expect(note).toContainText(name);
    await expect(note.getByRole("button")).toHaveCount(2);
    await expect(page.getByRole("switch", { name })).toHaveCount(0);
    await expect(button(page, zh ? "打开应用" : "Open app")).toBeEnabled();
    await capture(page, language + "-setup");
    await expect.poll(() => page.evaluate(() => window.usageTest.enabled)).toBe(true);
    expect(await page.evaluate(() => window.usageTest.decisions)).toEqual([]);
  });

  test(language + " legacy on gets a single notice", async ({ page }) => {
    await open(page, { language, legacy: true });
    await expect(page.locator(".usage-notice")).toBeVisible();
    await button(page, zh ? "知道了" : "Got it").click();
    await button(page, zh ? "设置" : "Settings").click();
    await button(page, zh ? "隐私" : "Privacy").click();
    await expect(page.getByRole("switch", { name })).toBeChecked();
    expect(await page.evaluate(() => window.usageTest.installation_consent)).toBe(true);
    await capture(page, language + "-privacy-legacy");
  });

  test(language + " legacy off is preserved", async ({ page }) => {
    await open(page, { language, optedOut: true });
    await expect(page.locator(".usage-notice")).toHaveCount(0);
    await button(page, zh ? "设置" : "Settings").click();
    await button(page, zh ? "隐私" : "Privacy").click();
    await expect(page.getByRole("switch", { name })).not.toBeChecked();
  });

  test(language + " compact notice and setup stay usable", async ({ page }) => {
    await open(page, { language, setup: true });
    await page.setViewportSize({ width: 560, height: 430 });
    await expect(page.locator(".usage-setup-notice")).toBeInViewport();
    await expect(button(page, zh ? "去设置" : "Go to Settings")).toBeInViewport();
    await capture(page, language + "-setup-compact");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(560);
  });
}

test("a gated build does not ask and keeps the local preview available", async ({ page }) => {
  await open(page, { available: false });
  await expect(page.locator("meowcal-usage .usage-panel")).toHaveCount(0);
  await button(page, "Settings").click();
  await button(page, "Privacy").click();
  await expect(page.getByRole("switch")).toBeDisabled();
  await expect(page.locator(".usage-invite")).toHaveCount(0);
  await expect(page.locator("meowcal-usage")).toContainText("No usage statistics are sent");
  await page.evaluate(() => {
    window.usageTest.body = null;
  });
  await button(page, "Usage details").click();
  await page.getByRole("dialog").locator(".usage-raw summary").click();
  await expect(page.getByRole("dialog")).toContainText("No new sessions");
  expect(await page.evaluate(() => window.usageTest.asked)).toBe(false);
});

test("failed consent writes restore the switch", async ({ page }) => {
  await open(page);
  await button(page, "Got it").click();
  await button(page, "Settings").click();
  await button(page, "Privacy").click();
  const toggle = page.getByRole("switch");
  await expect(toggle).toBeChecked();
  await page.evaluate(() => {
    window.usageTest.fail = true;
  });
  await toggle.click();
  await expect(page.getByRole("alert")).toContainText("Couldn’t save");
  await expect(toggle).toBeChecked();
});

test("Home notice Go to Settings opens Privacy directly", async ({ page }) => {
  await open(page);
  await button(page, "Go to Settings").click();
  await expect(page.getByRole("switch", { name: "Help improve Meowcal Sub’s features and performance" })).toBeChecked();
  expect(await page.evaluate(() => window.usageTest.decisions)).toEqual([]);
});

test("Setup notice can request Privacy on completed wizard close", async ({ page }) => {
  await open(page, { setup: true });
  await button(page, "Go to Settings").click();
  await expect.poll(() => page.evaluate(() => window.usageTest.wizardClose)).toMatchObject({
    modelDownloaded: true,
    openPrivacy: true,
  });
});

test("compact English Sketch Home waits until the complete notice is readable", async ({ page }) => {
  await open(page, { compact: true, lastAreas: true, clipped: true });
  const card = page.locator(".usage-notice");
  await expect(card).toBeVisible();
  await expect(page.getByRole("button", { name: /Use last areas/ })).toBeVisible();
  await expect(card.locator(".usage-notice-copy")).not.toBeInViewport({ ratio: 1 });
  // Wait for two real rendering opportunities and verify no native receipt.
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  expect(await page.evaluate(() => window.usageTest.noticeReceipts)).toBe(0);
  expect(await page.evaluate(() => window.usageTest.enabled)).toBe(false);
  await page.locator("#usage-test-clipping").evaluate((style) => style.remove());
  await expect(card.locator(".usage-notice-copy")).toBeInViewport({ ratio: 1 });
  await expect(button(page, "Go to Settings")).toBeInViewport({ ratio: 1 });
  await expect.poll(() => page.evaluate(() => window.usageTest.noticeReceipts)).toBe(1);
  await expect(button(page, "Go to Settings")).toBeEnabled();
  await capture(page, "en-sketch-home-compact-saved");
  await button(page, "Go to Settings").click();
  await expect(page.getByRole("switch", { name: "Help improve Meowcal Sub’s features and performance" })).toBeChecked();
  expect(await page.evaluate(() => window.usageTest.noticeReceipts)).toBe(1);
});
