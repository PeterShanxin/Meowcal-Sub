import { expect, test } from "@playwright/test";
import { button, open, openPrivacy } from "./usage-test-helpers.mjs";

function milliseconds(value) {
  return Math.max(
    ...value.split(",").map((duration) => {
      const parsed = parseFloat(duration);
      return duration.trim().endsWith("ms") ? parsed : parsed * 1000;
    }),
  );
}

async function motion(dialog) {
  return dialog.evaluate((element) => {
    const style = getComputedStyle(element);
    const backdrop = getComputedStyle(element, "::backdrop");
    return {
      properties: style.transitionProperty,
      duration: style.transitionDuration,
      backdrop: backdrop.transitionDuration,
    };
  });
}

for (const family of ["classic", "sketch", "minimal"]) {
  for (const mode of ["light", "dark"]) {
    test(`${family} ${mode}: dialogs share one restrained motion`, async ({ page }, testInfo) => {
      await open(page, {
        family,
        mode,
        seen: true,
        compact: testInfo.project.name.includes("compact"),
        appearance: { origin: "chosen" },
      });
      await expect(page.locator("html")).not.toHaveClass(/theme-fading/);
      const feedback = button(page, "Feedback");
      await feedback.click();
      const composer = page.locator(".feedback-dialog[open]");
      await expect(composer).toBeVisible();
      const first = await motion(composer);
      expect(first.properties).toContain("opacity");
      expect(first.properties).toContain("scale");
      expect(milliseconds(first.duration)).toBeGreaterThanOrEqual(120);
      expect(milliseconds(first.duration)).toBeLessThanOrEqual(300);
      await expect(composer).toHaveCSS("opacity", "1");
      await page.keyboard.press("Escape");
      await expect(composer).toBeHidden();
      await expect(feedback).toBeFocused();

      await openPrivacy(page);
      const details = button(page, "Usage details");
      await details.click();
      const usage = page.locator(".usage-dialog[open]");
      await expect(usage).toBeVisible();
      const second = await motion(usage);
      expect(second.properties).toBe(first.properties);
      expect(second.duration).toBe(first.duration);
      expect(second.backdrop).toBe(first.backdrop);
      await expect(usage).toHaveCSS("opacity", "1");
      await page.keyboard.press("Escape");
      await expect(usage).toBeHidden();
      await expect(details).toBeFocused();
    });
  }
}

for (const reduced of ["system", "setting"]) {
  test(`${reduced}: reduced motion includes modal backdrops and preserves focus`, async ({
    page,
  }, testInfo) => {
    if (reduced === "system") await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, {
      seen: true,
      compact: testInfo.project.name.includes("compact"),
      appearance: { origin: "chosen", ...(reduced === "setting" ? { reduceMotion: true } : {}) },
    });
    if (reduced === "setting")
      await expect(page.locator("html")).toHaveAttribute("data-reduce-motion", "true");
    await openPrivacy(page);
    const details = button(page, "Usage details");
    await details.click();
    const usage = page.locator(".usage-dialog[open]");
    const style = await motion(usage);
    expect(milliseconds(style.duration)).toBeLessThan(1);
    expect(milliseconds(style.backdrop)).toBeLessThan(1);
    await page.keyboard.press("Escape");
    await expect(usage).toBeHidden();
    await expect(details).toBeFocused();
  });
}

test("Help lists real guides, with theme choices still in General", async ({ page }, testInfo) => {
  await open(page, {
    seen: true,
    compact: testInfo.project.name.includes("compact"),
    appearance: { origin: "chosen" },
  });
  await button(page, "Settings").click();
  await button(page, "Help").click();
  await expect(page.getByRole("button", { name: /^Watch: / })).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Themes: take a look" })).toHaveCount(0);
  await button(page, "General").click();
  await expect(page.locator("#theme-label")).toBeVisible();
});

for (const reduced of [false, true]) {
  test(`Setup shares dialog and button feedback; reduced motion: ${reduced}`, async ({
    page,
  }, testInfo) => {
    if (reduced) await page.emulateMedia({ reducedMotion: "reduce" });
    await open(page, {
      setup: true,
      compact: testInfo.project.name.includes("compact"),
      appearance: { origin: "chosen" },
    });
    const details = button(page, "Details");
    await details.click();
    const usage = page.locator(".usage-dialog[open]");
    const style = await motion(usage);
    expect(style.properties).toContain("scale");
    expect(milliseconds(style.duration)).toBeLessThanOrEqual(reduced ? 1 : 300);
    if (!reduced) expect(milliseconds(style.duration)).toBeGreaterThanOrEqual(120);
    await expect(usage).toHaveCSS("opacity", "1");
    const close = usage.getByRole("button", { name: "Close" });
    await close.hover();
    await page.mouse.down();
    await expect(close).toHaveCSS("opacity", "0.86");
    await expect(close).toHaveCSS("scale", reduced ? "1" : "0.985");
    await page.mouse.up();
    await expect(usage).toBeHidden();
    await expect(details).toBeFocused();
  });
}
