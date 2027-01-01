import { expect, test } from "@playwright/test";
import { button, capture, open } from "./usage-test-helpers.mjs";

for (const family of ["sketch", "minimal", "classic"]) {
  test(family + " old off invitation waits for an explicit enable", async ({ page }) => {
    await open(page, { optedOut: true, legacyReinvite: true, family });
    const invite = page.locator(".invite-corner");
    await expect(invite).toBeVisible();
    await expect(invite.getByRole("button", { name: "Turn on" })).toBeEnabled();
    await expect(invite.locator(":scope > .invite-cat")).toHaveCount(family === "sketch" ? 1 : 0);
    expect(await page.evaluate(() => window.usageTest.inviteReceipts)).toBe(1);
    expect(await page.evaluate(() => window.usageTest.noticeReceipts)).toBe(0);
    expect(await page.evaluate(() => window.usageTest.enabled)).toBe(false);
    await capture(page, family + "-legacy-off");
    await invite.getByRole("button", { name: "Details", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(".usage-retention dt")).toHaveCount(4);
    await expect(dialog.locator(".usage-raw, pre")).toHaveCount(0);
    await capture(page, family + "-details");
    await button(page, "Close").click();
    expect(await page.evaluate(() => window.usageTest.enabled)).toBe(false);
    await invite.getByRole("button", { name: "Turn on" }).click();
    await expect(invite).toHaveAttribute("data-stage", "thanks");
    expect(await page.evaluate(() => window.usageTest.decisions)).toEqual([true]);
    expect(await page.evaluate(() => window.usageTest.enabled)).toBe(true);
    await capture(page, family + "-legacy-enabled");
    await button(page, "Settings").click();
    await button(page, "Privacy").click();
    await page.getByRole("switch").uncheck();
    await button(page, "Home").click();
    await expect(invite).toHaveCount(0);
  });
}

test("clipped legacy invitation stays off on ignore", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, {
    compact: true,
    lastAreas: true,
    optedOut: true,
    legacyReinvite: true,
    clipped: true,
  });
  const invite = page.locator(".invite-corner");
  await expect(invite).toBeVisible();
  await expect(invite.getByRole("button", { name: "Turn on" })).toBeDisabled();
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
  expect(await page.evaluate(() => window.usageTest.inviteReceipts)).toBe(0);
  await page.locator("#usage-test-clipping").evaluate((style) => style.remove());
  await expect(invite.getByRole("button", { name: "Turn on" })).toBeEnabled();
  expect(await page.evaluate(() => window.usageTest.inviteReceipts)).toBe(1);
  await expect(invite.locator(".invite-detail")).toBeInViewport({ ratio: 1 });
  await button(page, "Settings").click();
  await button(page, "Privacy").click();
  await expect(
    page.getByRole("switch", { name: "Help improve Meowcal Sub’s features and performance" }),
  ).not.toBeChecked();
  await button(page, "Home").click();
  await expect(invite).toHaveCount(0);
  expect(await page.evaluate(() => window.usageTest.decisions)).toEqual([]);
  await open(page, { optedOut: true, legacyReinvite: true, invitationSeen: true });
  await expect(invite).toHaveCount(0);
  expect(await page.evaluate(() => window.usageTest.inviteReceipts)).toBe(0);
});

test("dismissed legacy invitation stays off and never repeats", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, { optedOut: true, legacyReinvite: true });
  const invite = page.locator(".invite-corner");
  await expect(invite.getByRole("button", { name: "Turn on" })).toBeEnabled();
  await invite.getByRole("button", { name: "Dismiss" }).click();
  await expect(invite).toHaveCount(0);
  expect(await page.evaluate(() => window.usageTest.decisions)).toEqual([false]);
  expect(await page.evaluate(() => window.usageTest.enabled)).toBe(false);
  await open(page, { optedOut: true, legacyReinvite: true, invitationSeen: true });
  await expect(invite).toHaveCount(0);
});
