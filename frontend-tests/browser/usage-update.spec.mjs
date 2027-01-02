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

// Who shared in 0.20.1 and has been told about the themes.
const appearance = { notice: "shown" };
const line = (page) => page.locator(".usage-update");
const agree = (page, zh = false) =>
  line(page).getByRole("button", { name: zh ? "同意" : "Agree", exact: true });
/** How much the outline stands out from the card it is on. */
function outlineContrast(element) {
  const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const layers = [];
  for (let el = element.parentElement; el; el = el.parentElement)
    layers.unshift(getComputedStyle(el).backgroundColor);
  const luminance = (colors) => {
    for (const color of ["#000", ...colors]) {
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
    }
    const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data].map((byte) => {
      const n = byte / 255;
      return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
    });
    return r * 0.2126 + g * 0.7152 + b * 0.0722;
  };
  const [low, high] = [
    luminance(layers),
    luminance([...layers, getComputedStyle(element).borderTopColor]),
  ].sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
}
const details = (page) => page.locator(".usage-update-dialog");

for (const family of ["sketch", "minimal", "classic"]) {
  for (const mode of ["light", "dark"]) {
    for (const language of ["en", "zh-CN"]) {
      for (const compact of [false, true]) {
        const zh = language === "zh-CN";
        const label = [family, mode, language, compact ? "compact" : "default"].join("-");

        test(
          label + " news about the statistics is one line with its details",
          async ({ page }) => {
            await page.emulateMedia({ reducedMotion: "reduce" });
            await open(page, {
              family,
              mode,
              language,
              compact,
              earlier: "counts",
              seen: true,
              appearance,
            });
            await expect(agree(page, zh)).toBeInViewport({ ratio: 1 });
            const text = line(page).getByRole("status");
            const lines = await text.evaluate(
              (p) => p.clientHeight / parseFloat(getComputedStyle(p).lineHeight),
            );
            expect(lines).toBeLessThan(1.5);
            // The outline tells where the button is, so it needs 3:1 (WCAG 1.4.11).
            expect(await agree(page, zh).evaluate(outlineContrast)).toBeGreaterThanOrEqual(3);
            await agree(page, zh).focus();
            await page.keyboard.press("Shift+Tab");
            await page.keyboard.press("Tab");
            await expect(agree(page, zh)).toBeFocused();
            await expect(agree(page, zh)).not.toHaveCSS("outline-style", "none");
            await agree(page, zh).blur();
            await capture(page, label + "-update");
            await text.getByRole("button").click();
            for (const words of zh
              ? ["用来减少漏句", "用来打磨现有主题", "都是匿名统计", "会像这样通知你"]
              : [
                  "To miss fewer lines",
                  "To refine the current themes",
                  "anonymous",
                  "later changes",
                ])
              await expect(details(page)).toContainText(words);
            const hidden = await details(page)
              .locator(".usage-details")
              .first()
              .evaluate((box) => [
                box.scrollWidth - box.clientWidth,
                box.scrollHeight - box.clientHeight,
              ]);
            for (const overflow of hidden) expect(overflow).toBeLessThanOrEqual(1);
            await capture(page, label + "-update-details");
          },
        );
      }
    }
  }
}

for (const earlier of ["on", "counts"]) {
  test(`who shares since an earlier version (${earlier}) adds the new data by agreeing`, async ({
    page,
  }) => {
    await open(page, { earlier, seen: true, appearance });
    await agree(page).click();
    await expect(line(page)).toHaveCount(0);
    expect((await recorded(page)).decisions).toEqual([true]);
    await openPrivacy(page);
    await expect(page.locator("#usage-disclosure")).toContainText("theme");
    await button(page, "Home").click();
    await settle(page);
    await expect(line(page)).toHaveCount(0);
  });
}

test("without an answer the line stays and nothing changes, in later runs too", async ({
  page,
}) => {
  for (let run = 0; run < 2; run++) {
    await open(page, { earlier: "counts", seen: true, appearance });
    await expect(line(page)).toBeVisible();
    await openPrivacy(page);
    await expect(page.locator("#usage-disclosure")).not.toContainText("theme");
    await button(page, "Home").click();
    await expect(line(page)).toBeVisible();
    expect(await recorded(page)).toEqual({ decisions: [], invitations: 0, choice: true });
  }
});

test("the details list everything that is sent and turn sharing off", async ({ page }) => {
  await open(page, { earlier: "counts", seen: true, appearance });
  await line(page).getByRole("button", { name: "Details" }).click();
  await button(page, "View all statistics").click();
  const list = page.locator(".usage-update-dialog .usage-category");
  await expect(list).toContainText("recovered by a retry or missed, why they were missed");
  await expect(list).toContainText("theme and how it was set");
  await button(page, "Close").last().click();
  expect((await recorded(page)).decisions).toEqual([]);
  await button(page, "Turn off sharing").click();
  await expect(line(page)).toHaveCount(0);
  expect(await recorded(page)).toEqual({ decisions: [false], invitations: 0, choice: false });
});

test("an answer that cannot be saved can be given again", async ({ page }) => {
  await open(page, { earlier: "counts", seen: true, appearance });
  await page.evaluate(() => (window.usageTest.fail = true));
  await agree(page).click();
  await expect(line(page).getByRole("alert").first()).toContainText("Couldn’t save");
  await page.evaluate(() => (window.usageTest.fail = false));
  await agree(page).click();
  await expect(line(page)).toHaveCount(0);
  expect((await recorded(page)).decisions).toEqual([true]);
});

for (const options of [
  { earlier: null, seen: true, appearance },
  { earlier: "off", seen: true, appearance },
  { earlier: "lines", seen: true, appearance },
  { earlier: "counts", seen: true, available: false, appearance },
]) {
  test("no news about the statistics with " + JSON.stringify(options), async ({ page }) => {
    await open(page, options);
    await statusRead(page);
    await expect(line(page)).toHaveCount(0);
  });
}

test("a tour or the theme notice comes first, and the line in a later run", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const user = { earlier: "counts", seen: true, appearance };
  await open(page, { ...user, translated: true });
  const tour = page.locator("dialog.feature-tour");
  await expect(tour).toBeVisible();
  await expect(line(page)).toHaveCount(0);
  const classic = { ...user, family: "classic" };
  await page.evaluate(() => localStorage.removeItem("meowcal.translatedOnce.v1"));
  await open(page, { ...classic, appearance: { origin: "kept", notice: "none" } });
  await expect(page.locator(".theme-notice")).toBeVisible();
  await expect(line(page)).toHaveCount(0);
  await open(page, { ...classic, appearance: { origin: "kept", notice: "shown" } });
  await expect(line(page)).toBeVisible();
});
