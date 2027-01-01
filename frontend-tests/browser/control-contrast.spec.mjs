import { fileURLToPath } from "node:url";
import { expect } from "@playwright/test";
import { defaultSettings } from "../../src/ui/settings-defaults.ts";
import { subtitleCatalog } from "../subtitle-catalog.ts";
import { openOverlay, test } from "./overlay-fixture.mjs";

const THEMES = [
  "midnight",
  "porcelain",
  "aurora",
  "cinema",
  "sketch-light",
  "sketch-dark",
  "minimal-light",
  "minimal-dark",
];

/**
 * The visible controls whose edge stands out less than 3:1 from what is around
 * them (WCAG 1.4.11). An edge is a border, or for a slider and a switch the
 * knob, which is what tells where they are and how they are set. Disabled
 * controls are exempt. `seen` names every control that was measured.
 */
function faintControls(page, theme, root = "body") {
  return page.evaluate(
    ({ theme, root }) => {
      const themed = document.querySelector("#translation-island") ?? document.documentElement;
      themed.dataset.theme = theme;
      if (root === "#translation-island")
        themed.dataset.family = /^(sketch|minimal)-/.exec(theme)?.[1] ?? "classic";
      const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
      const luminance = (layers) => {
        ctx.clearRect(0, 0, 1, 1);
        for (const color of layers) {
          ctx.fillStyle = color;
          ctx.fillRect(0, 0, 1, 1);
        }
        const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data].map((byte) => {
          const n = byte / 255;
          return n <= 0.04045 ? n / 12.92 : ((n + 0.055) / 1.055) ** 2.4;
        });
        return r * 0.2126 + g * 0.7152 + b * 0.0722;
      };
      const contrast = (ground, ...edge) => {
        const [low, high] = [luminance(ground), luminance([...ground, ...edge])].sort(
          (a, b) => a - b,
        );
        return (high + 0.05) / (low + 0.05);
      };
      const ground = (element) => {
        const layers = [];
        for (let el = element; el; el = el.parentElement)
          layers.unshift(getComputedStyle(el).backgroundColor);
        return ["#000", ...layers];
      };
      // A slider knob is not in any computed style, so read its rules: its ring, and its fill.
      const knob = (el) => {
        const part = "::-webkit-slider-thumb";
        const rules = [...document.styleSheets]
          .flatMap((sheet) => [...sheet.cssRules])
          .filter((rule) => rule.selectorText?.endsWith(part))
          .filter((rule) => el.matches(rule.selectorText.replace(part, "")));
        const probe = el.parentElement.appendChild(document.createElement("i"));
        for (const { style } of rules) {
          if (style.boxShadow) probe.style.boxShadow = style.boxShadow;
          if (style.background) probe.style.background = style.background;
        }
        const { boxShadow, backgroundColor } = getComputedStyle(probe);
        const ring = boxShadow.match(/(?:rgba?|color)\([^)]*\)/g).at(-1);
        probe.remove();
        return [ring, backgroundColor];
      };
      const name = (el) =>
        `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}${[...el.classList].map((c) => `.${c}`).join("")}`;
      const result = { seen: [], faint: [] };
      const controls = document
        .querySelector(root)
        .querySelectorAll(
          'button, select, textarea, input, [contenteditable="true"], label > span, .style-plates, .feedback-editor, .feedback-pane-switch',
        );
      for (const el of controls) {
        if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
        if (el.matches(":disabled") || el.closest("fieldset:disabled")) continue;
        const style = getComputedStyle(el);
        let ratio;
        let threshold = 3;
        if (el.matches(".slider"))
          ratio = Math.max(...knob(el).map((edge) => contrast(ground(el), edge)));
        else if (el.matches(".switch"))
          ratio = contrast(ground(el), getComputedStyle(el, "::before").backgroundColor);
        else if (parseFloat(style.borderTopWidth) && style.borderTopStyle !== "none") {
          const edge = style.borderTopColor;
          // A solid button is its own edge; any other clear border is no edge.
          if (/,\s*0\)$|\/\s*0\)$/.test(edge) && !el.matches(".primary-button")) continue;
          // A border is painted over the control's own fill.
          ratio = contrast(ground(el.parentElement), style.backgroundColor, edge);
        } else if (el.matches("#island-pair .language-trigger, .session-panel .language-trigger")) {
          // Without an edge, the name itself tells where the control is.
          ratio = contrast(ground(el), style.color);
          threshold = 4.5;
        } else continue;
        result.seen.push(name(el));
        if (ratio < threshold) result.faint.push(`${name(el)} ${ratio.toFixed(2)}`);
      }
      return result;
    },
    { theme, root },
  );
}

async function checkThemes(page, wanted, root, themes = THEMES) {
  // Measure settled colors, not one halfway through a theme change. The selector
  // has to outrank the app's own `.theme-fading *`.
  const still = "transition: none !important; animation: none !important;";
  await page.addStyleTag({
    content: `html:root, html:root *, html:root *::before { ${still} }`,
  });
  for (const theme of themes) {
    let faint;
    const measure = async () => {
      const result = await faintControls(page, theme, root);
      faint = result.faint;
      return result.seen.join(" ");
    };
    await expect.poll(measure, `${theme}: measured controls`).toMatch(wanted);
    expect(faint, theme).toEqual([]);
  }
}

async function openPage(page, path = "/", family = defaultSettings.appearance.family) {
  await page.route("**/api/**", (route) => route.fulfill({ json: null }));
  await page.route("**/api/settings", (route) =>
    route.fulfill({
      json: {
        ...defaultSettings,
        appearance: { ...defaultSettings.appearance, family },
        uiLanguage: "en",
        sourceLanguage: "en",
        targetLanguage: "zh-CN",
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
  await page.goto(path);
}

const PAIR = /language-source.*language-target/;
// The search of a Sketch or Minimal list has no box of its own to measure.
for (const [family, themes, home, wanted] of [
  ["classic", THEMES.slice(0, 4), /language-source.*language-target.*input/, /choice-trigger/],
  ["sketch", ["sketch-light", "sketch-dark"], PAIR, /slider.*appearance-reset/],
  ["minimal", ["minimal-light", "minimal-dark"], PAIR, /slider.*appearance-reset/],
]) {
  test(`controls on Home stand out in ${family}`, async ({ page }) => {
    await openPage(page, "/", family);
    await page.locator(".language-target").click();
    await checkThemes(page, home, "body", themes);
  });

  test(`controls on Subtitle style stand out in ${family}`, async ({ page }) => {
    await openPage(page, "/", family);
    await page.getByRole("button", { name: "Subtitle style", exact: true }).click();
    await expect(page.getByRole("slider").first()).toBeEnabled();
    await checkThemes(page, wanted, "body", themes);
  });
}

test("controls in the settings sections stand out in every theme", async ({ page }) => {
  await openPage(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  // Without a backend, Privacy and Shortcuts have no controls to show.
  await page.evaluate(() =>
    document
      .querySelector("meowcal-app")
      .controller.publish({ update: { kind: "available", version: "9.0.0", notes: null } }),
  );
  const sections = page.locator(".settings-side button");
  for (const [name, wanted] of [
    ["General", /select.*switch/],
    ["Translation", /select.*switch/],
    ["Engine", /secondary-button/],
    ["Logs", /select.*switch/],
    ["Help", /secondary-button/],
    ["About", /primary-button\.compact.*switch|switch.*primary-button\.compact/],
  ]) {
    await sections.filter({ hasText: name }).click();
    await page.locator("details").evaluateAll((all) => all.forEach((one) => (one.open = true)));
    await checkThemes(page, wanted);
  }
});

async function openFeedbackForContrast(page) {
  // Browser preview has no native diagnostics and deliberately locks the form.
  // Provide the same synthetic native preview as the feedback browser suite.
  await page.evaluate(() => {
    const invoke = window.TauriBridge.invoke;
    window.TauriBridge.invoke = async (command, args) => {
      if (command === "feedback_preview") {
        return {
          snapshotId: "contrast-fixture",
          receiverOrigin: "https://reports.example.test",
          version: "0.20.0",
          windows: "Windows 11 (fixture)",
          stages: [],
          materials: [],
        };
      }
      if (command === "feedback_pending") return [];
      return invoke(command, args);
    };
  });
  await page
    .getByRole("button", { name: /feedback/i })
    .first()
    .click();
  await expect(page.locator(".feedback-title")).toBeEnabled();
}

test("controls in the feedback dialog stand out in every theme", async ({ page }) => {
  for (const [family, themes] of [
    ["classic", THEMES.slice(0, 4)],
    ["sketch", ["sketch-light", "sketch-dark"]],
    ["minimal", ["minimal-light", "minimal-dark"]],
  ]) {
    await openPage(page, "/", family);
    await openFeedbackForContrast(page);
    await checkThemes(
      page,
      /select.*feedback-title.*feedback-editor/,
      ".feedback-dialog[open]",
      themes,
    );
  }
});

for (const family of ["classic", "sketch", "minimal"]) {
  const corners = { classic: "14px", sketch: "20px", minimal: "4px" };
  test(`feedback surfaces follow only the ${family} family`, async ({ page }) => {
    await openPage(page, "/", family);
    await openFeedbackForContrast(page);
    const dialog = page.locator("meowcal-feedback .feedback-dialog");
    await expect(dialog).toHaveCSS("border-radius", corners[family]);
    if (family === "minimal") {
      await expect(page.locator(".feedback-editor")).toHaveCSS("border-radius", "3px");
      await checkThemes(page, /select.*feedback-title.*feedback-editor/, "body", [
        "minimal-light",
        "minimal-dark",
      ]);
      const preview = page.locator(".feedback-preview");
      await expect(preview).toHaveCSS("background-color", "rgb(34, 43, 53)");
    } else {
      await expect(page.locator(".feedback-preview")).toHaveCSS(
        "background-color",
        "rgba(0, 0, 0, 0)",
      );
    }
  });
}
test("controls in setup stand out in every theme", async ({ page }) => {
  await openPage(page, "/wizard.html");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await checkThemes(page, /language-source.*language-target/);
});

test("controls on the island stand out in every theme", async ({ page }) => {
  await openOverlay(page);
  await page.evaluate(() => window.overlayTest.line());
  await page.getByRole("button", { name: "Subtitle style", exact: true }).click();
  await expect(page.locator("#island-font-size")).toBeVisible();
  await checkThemes(page, /island-font-size.*island-plate-opacity/, "#translation-island");
  await page.keyboard.press("Escape");
  await expect(page.locator("#island-pair .language-target")).toBeVisible();
  await checkThemes(page, /language-source.*language-target/, "#translation-island");
});

for (const [family, theme] of [
  ["classic", "porcelain"],
  ["sketch", "sketch-light"],
  ["minimal", "minimal-light"],
  ["classic", "midnight"],
  ["sketch", "sketch-dark"],
  ["minimal", "minimal-dark"],
]) {
  test(`all ${family} icon drawings stay visible at button sizes in ${theme}`, async ({
    page,
  }, info) => {
    await openPage(page, "/", family);
    await page.setViewportSize({ width: 1000, height: 700 });
    const report = await page.evaluate(
      async ({ family, theme, fixture }) => {
        const { gallery } = await import(fixture);
        return gallery(family, theme);
      },
      {
        family,
        theme,
        fixture: `/@fs/${fileURLToPath(new URL("./icons-fixture.ts", import.meta.url)).replaceAll("\\", "/")}`,
      },
    );
    expect(report).toEqual({ count: 40, sketch: true, invalid: 0 });
    await page.screenshot({ path: info.outputPath("icons.png"), animations: "disabled" });
    await page.locator(".sample-glyph").nth(1).locator("xpath=ancestor::button").focus();
    await page.emulateMedia({ forcedColors: "active" });
    await page.screenshot({
      path: info.outputPath("icons-high-contrast.png"),
      animations: "disabled",
    });
  });
}
