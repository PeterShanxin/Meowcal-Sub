import { expect } from "@playwright/test";
import { openOverlay, test } from "./overlay-fixture.mjs";

const wear = (page, appearance) =>
  page.evaluate(
    (appearance) =>
      window.overlayTest.emit("ui-appearance-changed", { ...appearance, reduceMotion: true }),
    appearance,
  );
const looks = (page, selector) =>
  page.locator(selector).evaluate((element) => {
    const { backgroundColor, borderTopLeftRadius } = getComputedStyle(element);
    return { backgroundColor, borderTopLeftRadius };
  });

test("every theme but Minimal shares one light and one dark island", async ({ page }) => {
  await openOverlay(page);
  await page.evaluate(() => window.overlayTest.line());
  const island = page.locator("#translation-island");
  await expect(island).toHaveAttribute("data-state", "controls", { timeout: 5000 });
  const classic = (theme) => ({ family: "classic", mode: "system", theme });
  const sketch = (mode) => ({ family: "sketch", mode, theme: "aurora" });
  for (const [theme, others] of [
    ["porcelain", [sketch("light")]],
    ["midnight", [sketch("dark"), classic("aurora"), classic("cinema")]],
  ]) {
    await wear(page, classic(theme));
    await expect(island).toHaveAttribute("data-theme", theme);
    const own = await looks(page, "#translation-island");
    for (const other of others) {
      await wear(page, other);
      await expect(island).toHaveAttribute("data-family", "classic");
      await expect(island).toHaveAttribute("data-theme", theme);
      await expect(page.locator("#island-tooltip")).toHaveAttribute("data-theme", theme);
      expect(await looks(page, "#translation-island")).toEqual(own);
    }
  }
});

test("the shared island follows Windows between light and dark", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await openOverlay(page);
  const island = page.locator("#translation-island");
  await wear(page, { family: "sketch", mode: "system", theme: "midnight" });
  await expect(island).toHaveAttribute("data-theme", "porcelain");
  await page.emulateMedia({ colorScheme: "dark" });
  await expect(island).toHaveAttribute("data-theme", "midnight");
});

test("Minimal keeps an island of its own, light and dark", async ({ page }) => {
  await openOverlay(page);
  await page.evaluate(() => window.overlayTest.line());
  const island = page.locator("#translation-island");
  for (const mode of ["light", "dark"]) {
    await wear(page, { family: "minimal", mode, theme: "midnight" });
    await expect(island).toHaveAttribute("data-theme", `minimal-${mode}`);
    await expect
      .poll(async () => (await looks(page, "#translation-island")).borderTopLeftRadius)
      .toBe("7px");
  }
});
