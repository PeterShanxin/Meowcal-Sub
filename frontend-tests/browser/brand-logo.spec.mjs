import { expect, test } from "@playwright/test";
import { defaultSettings } from "../../src/ui/settings-defaults.ts";
import { subtitleCatalog } from "../subtitle-catalog.ts";

const cases = [
  ["classic", "dark", "midnight", "#b5a4e5", "#b3bccd", "#f3f5fa", "#191b21"],
  ["classic", "light", "porcelain", "#b5a4e5", "#525764", "#262931", "#f7f6f2"],
  ["classic", "dark", "aurora", "#b5a4e5", "#bdb7dc", "#f2f0ff", "#191b21"],
  ["classic", "dark", "cinema", "#b5a4e5", "#c9bea9", "#f7f0e3", "#191b21"],
  ["sketch", "light", "porcelain", "#1f7a70", "#26272b", "#26272b", "#fffdf9"],
  ["sketch", "dark", "midnight", "#7d89da", "#ece6d9", "#ece6d9", "#131827"],
  ["minimal", "light", "porcelain", "#2f4a70", "#1c2736", "#1c2736", "#ffffff"],
  ["minimal", "dark", "midnight", "#b7cbe6", "#eef3f9", "#eef3f9", "#181d23"],
];

const rgb = (hex) =>
  "rgb(" +
  hex
    .slice(1)
    .match(/../g)
    .map((part) => parseInt(part, 16))
    .join(", ") +
  ")";

async function openHome(page, appearance) {
  await page.route("**/api/**", (route) => route.fulfill({ json: null }));
  await page.route("**/api/settings", (route) =>
    route.fulfill({
      json: {
        ...defaultSettings,
        appearance: {
          ...defaultSettings.appearance,
          ...appearance,
          origin: "chosen",
          notice: "explored",
        },
        uiLanguage: "en",
        translation: {
          ...defaultSettings.translation,
          localEngine: { model: "hy-mt", timeoutMs: 30000, cpuOnly: false },
        },
      },
    }),
  );
  await page.route("**/api/subtitle-languages", (route) =>
    route.fulfill({ json: subtitleCatalog }),
  );
  await page.route("**/api/ocr/languages", (route) => route.fulfill({ json: ["en-US", "ja-JP"] }));
  await page.route("**/api/engine/{status,refresh}", (route) =>
    route.fulfill({ json: { phase: "ready", serviceRunning: true, installed: true } }),
  );
  await page.addInitScript(() => localStorage.setItem("meowcal.setupAcknowledged", "true"));
  await page.goto("/");
  await expect(page.locator(".titlebar-identity .logo")).toBeVisible();
}

async function checkLogo(logo, family, back, ink, card, width) {
  const rear = logo.locator("rect").nth(0);
  const front = logo.locator("rect").nth(1);
  const lines = logo.locator("path");
  await expect(logo).toHaveAttribute("viewBox", "0 0 24 24");
  await expect(logo).toHaveCSS("width", width);
  await expect(rear).toHaveCSS("fill", rgb(back));
  await expect(rear).toHaveCSS("opacity", family === "classic" ? "0.8" : "1");
  await expect(front).toHaveCSS("fill", rgb(card));
  await expect(front).toHaveCSS("stroke", rgb(ink));
  await expect(lines).toHaveCSS("stroke", rgb(ink));
  await expect(rear).toHaveCSS("rx", family === "minimal" ? "0.55px" : "2.5px");
  await expect(front).toHaveCSS("rx", family === "minimal" ? "0.55px" : "2.5px");
  await expect(lines).toHaveCSS("stroke-linecap", family === "minimal" ? "square" : "round");
  const path = await lines.evaluate((element) => getComputedStyle(element).d);
  if (family === "sketch") expect(path).toMatch(/Q/);
  else expect(path).not.toMatch(/Q/);
}

for (const [family, mode, theme, back, titleInk, aboutInk, card] of cases) {
  test(`brand mark follows ${family} ${family === "classic" ? theme : mode} without changing the tray mark`, async ({
    page,
  }) => {
    await openHome(page, { family, mode, theme });
    await expect(page.locator("html")).toHaveAttribute(
      "data-theme",
      family === "classic" ? theme : `${family}-${mode}`,
    );
    await checkLogo(page.locator(".titlebar-identity .logo"), family, back, titleInk, card, "16px");
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByRole("button", { name: "About", exact: true }).click();
    await expect(page.locator(".about-tile .logo")).toBeVisible();
    await checkLogo(page.locator(".about-tile .logo"), family, back, aboutInk, card, "30px");

    // The help illustration shows the installed tray mark, not the theme variant.
    const tray = page.locator(".tray-flyout .logo");
    await expect(tray.locator("rect").first()).toHaveCSS("fill", rgb("#b5a4e5"));
    await expect(tray.locator("rect").first()).toHaveCSS("rx", "2.5px");
    await expect(tray.locator("path")).toHaveCSS("stroke-linecap", "round");
  });
}
