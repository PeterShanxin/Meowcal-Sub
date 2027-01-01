import { expect, test } from "@playwright/test";
import {
  button,
  capture,
  open,
  openPrivacy,
  recorded,
  settle,
  statusRead,
} from "./usage-test-helpers.mjs";

const turnOn = (invite) => invite.getByRole("button", { name: "Turn on" });

for (const earlier of [null, "off"]) {
  const who = earlier ? "off in an earlier version" : "never answered";

  for (const family of ["sketch", "minimal", "classic"]) {
    test(`${who}: the ${family} invitation turns sharing on only when pressed`, async ({
      page,
    }) => {
      await open(page, { earlier, family });
      const invite = page.locator(".invite-corner");
      await expect(turnOn(invite)).toBeEnabled();
      await expect(invite.locator(":scope > .invite-cat")).toHaveCount(family === "sketch" ? 1 : 0);
      await expect.poll(async () => (await recorded(page)).invitations).toBe(1);
      expect((await recorded(page)).choice).not.toBe(true);
      await capture(page, [family, earlier ?? "new", "invite"].join("-"));
      await turnOn(invite).click();
      await expect(invite).toHaveAttribute("data-stage", "thanks");
      expect((await recorded(page)).decisions).toEqual([true]);
      await openPrivacy(page);
      await page.getByRole("switch").uncheck();
      await button(page, "Home").click();
      await expect(invite).toHaveCount(0);
    });
  }

  test(`${who}: dismissing is a no that nothing asks about again`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, { earlier });
    const invite = page.locator(".invite-corner");
    await invite.getByRole("button", { name: "Dismiss" }).click();
    await expect(invite).toHaveCount(0);
    expect((await recorded(page)).decisions).toEqual([false]);
    await open(page, { earlier: "off", seen: true });
    await statusRead(page);
    await expect(invite).toHaveCount(0);
  });
}

test("the invitation stays for the run and is used up only once it can be read", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, { compact: true, lastAreas: true, clipped: true });
  const invite = page.locator(".invite-corner");
  await expect(invite).toBeVisible();
  await settle(page);
  expect((await recorded(page)).invitations).toBe(0);
  await page.locator("#usage-test-clipping").evaluate((style) => style.remove());
  await expect.poll(async () => (await recorded(page)).invitations).toBe(1);
  await openPrivacy(page);
  await expect(page.getByRole("switch")).not.toBeChecked();
  await button(page, "Home").click();
  await expect(turnOn(invite)).toBeEnabled();
  await settle(page);
  expect(await recorded(page)).toEqual({ decisions: [], invitations: 1, choice: null });
  // Closing the app without an answer leaves sharing off, and the next launch does not ask.
  await open(page, { seen: true });
  await statusRead(page);
  await expect(invite).toHaveCount(0);
});

test("a failed answer can be given again", async ({ page }) => {
  await open(page);
  const invite = page.locator(".invite-corner");
  await page.evaluate(() => (window.usageTest.fail = true));
  await turnOn(invite).click();
  await expect(invite.getByRole("alert")).toContainText("Couldn’t save");
  await page.evaluate(() => (window.usageTest.fail = false));
  await turnOn(invite).click();
  await expect(invite).toHaveAttribute("data-stage", "thanks");
  expect((await recorded(page)).decisions).toEqual([true]);
});

test("the question has the start to itself; the tours wait for the next one", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, { earlier: "off", translated: true });
  const invite = page.locator(".invite-corner");
  const tour = page.locator("dialog.feature-tour");
  await expect(invite).toBeVisible();
  await expect(tour).toBeHidden();
  await invite.getByRole("button", { name: "Dismiss" }).click();
  await expect(invite).toHaveCount(0);
  await openPrivacy(page);
  await button(page, "Home").click();
  await settle(page);
  await expect(tour).toBeHidden();
  await open(page, { earlier: "off", seen: true, translated: true });
  await expect(tour.getByRole("heading")).toHaveText("Subtitles in two places? Add an area");
  await expect(invite).toHaveCount(0);
});

for (const outcome of ["enable", "dismiss", "ignore"]) {
  test(`earlier Classic user: statistics and theme notice cannot share a start (${outcome})`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    const options = {
      earlier: "off",
      family: "classic",
      appearance: { origin: "kept", notice: "none" },
    };
    await open(page, options);
    const invite = page.locator(".invite-corner");
    const theme = page.locator(".theme-notice");
    await expect(invite).toBeVisible();
    await expect.poll(async () => (await recorded(page)).invitations).toBe(1);
    await expect(theme).toHaveCount(0);
    if (outcome === "enable") {
      await turnOn(invite).click();
      await expect(invite).toHaveAttribute("data-stage", "thanks");
    } else if (outcome === "dismiss") {
      await invite.getByRole("button", { name: "Dismiss" }).click();
      await expect(invite).toHaveCount(0);
    }
    await openPrivacy(page);
    await button(page, "Home").click();
    await statusRead(page);
    await expect(theme).toHaveCount(0);
    // A new WebView run uses the same durable ledger, seeded from the prior receipt.
    // Do not mount the fake Home before the mocked native bridge is installed.
    await page.evaluate(() => localStorage.removeItem("meowcal.setupAcknowledged"));
    await open(page, { ...options, earlier: outcome === "enable" ? "on" : "off", seen: true });
    await statusRead(page);
    await expect(invite).toHaveCount(0);
    await expect(theme).toHaveText(/Two new themes: Sketch and Minimal/);
  });
}
