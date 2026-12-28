import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { formatUpdateFeedNotes } from "../../src/ui/update-notes.ts";

/** Intercept only update checks, before startup can start a real feed request.
 * `live` lets them through to the feed that the smoke build names. The bridge
 * publishes first and update-sources.js attaches `updates` after it. */
export async function installUpdaterFixture(page) {
  await page.addInitScript(() => {
    const fixture = { announcement: null, delivered: 0, live: false };
    globalThis.__updaterSmokeFixture = fixture;
    Object.defineProperty(globalThis, "TauriBridge", {
      configurable: true,
      set(bridge) {
        Object.defineProperty(globalThis, "TauriBridge", {
          configurable: true,
          writable: true,
          value: bridge,
        });
        if (bridge.isBrowserMode()) return;
        const intercept = (updates) => {
          const ask = updates.check;
          updates.check = async (options) => {
            if (fixture.live) return ask(options);
            if (!fixture.announcement) return null;
            fixture.delivered += 1;
            return {
              ...fixture.announcement,
              close: async () => {},
              install: async () => {
                throw Error("The updater smoke must not install anything");
              },
            };
          };
        };
        // update-sources.js adds `updates` after the bridge is published.
        let updates;
        Object.defineProperty(bridge, "updates", {
          configurable: true,
          enumerable: true,
          get: () => updates,
          set(value) {
            updates = value;
            if (value) intercept(value);
          },
        });
      },
    });
  });
}

/** Verify the normal Settings check path in the existing disposable native app. */
export async function verifyNativeUpdateNotes(page, output, installedVersion) {
  const release = new URL("../../docs/releases/v0.11.0.md", import.meta.url);
  const notes = formatUpdateFeedNotes(readFileSync(release, "utf8"));
  const [major, minor, patch] = installedVersion.split(/[.+-]/, 3).map(Number);
  const version = `${major}.${minor}.${patch + 1}`;
  await page
    .getByRole("navigation", { name: "设置分类" })
    .getByRole("button", { name: /^关于/ })
    .click();
  const autoCheck = page.getByRole("switch", { name: /自动检查更新/ });
  if (await autoCheck.isChecked()) await autoCheck.click();
  await expect(autoCheck).not.toBeChecked();
  const check = page.getByRole("button", { name: /^(检查更新|再次检查)$/ });
  await expect(check).toBeEnabled();
  await expect(page.locator(".update-badge")).toHaveCount(0);
  await page.evaluate(
    (announcement) => {
      if (globalThis.TauriBridge.isBrowserMode() || !globalThis.TauriBridge.updates)
        throw Error("Native updater unavailable");
      globalThis.__updaterSmokeFixture.announcement = announcement;
    },
    { version, notes },
  );
  await check.click();
  await expect.poll(() => page.evaluate(() => globalThis.__updaterSmokeFixture.delivered)).toBe(1);
  const row = page.locator(".list-row").filter({
    has: page.getByRole("button", { name: "下载并安装", exact: true }),
  });
  await expect(row.locator(".update-badge")).toHaveText("新");
  await expect(row.locator(".update-badge")).toBeVisible();
  await expect(row.getByRole("button", { name: "下载并安装", exact: true })).toBeEnabled();
  await row.screenshot({ path: join(output, "08-update-available.png"), animations: "disabled" });
  const card = page.getByRole("region", { name: `${version} 新内容` });
  const emphasis = card.locator("strong").filter({ hasText: /^Send$/ });
  await expect(emphasis).toBeVisible();
  await expect(emphasis).toHaveCSS("display", "inline");
  await expect(card.locator(".update-note-title").first()).toHaveCSS("display", "block");
  await expect(card).not.toContainText("**Send**");
  const more = card.getByText("展开更新详情", { exact: true });
  const fix = card.getByText("If a send fails, your draft stays in the form so you can try again.");
  await expect(fix).not.toBeVisible();
  const screenshot = (name) =>
    card.screenshot({ path: join(output, name), animations: "disabled" });
  await screenshot("06-update-notes-preview.png");
  await more.focus();
  await expect(more).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(fix).toBeVisible();
  await expect(card.getByRole("heading", { name: "修复与改进" })).toBeVisible();
  await expect(card.getByRole("link", { name: /完整更新说明/ })).toHaveAttribute(
    "href",
    `https://github.com/PeterShanxin/Meowcal-Sub/releases/tag/v${version}`,
  );
  await screenshot("07-update-notes-expanded.png");

  const screen = page.locator(".screen");
  const nav = page.getByRole("navigation", { name: "设置分类" });
  const translation = nav.getByRole("button", { name: "翻译", exact: true });
  const about = nav.getByRole("button", { name: /^关于/ });
  await screen.evaluate((element) => (element.scrollTop = element.scrollHeight));
  await expect.poll(() => screen.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await translation.evaluate((element) => element.focus({ preventScroll: true }));
  await page.keyboard.press("Enter");
  await expect(translation).toHaveAttribute("aria-current", "page");
  await expect(translation).toBeFocused();
  await expect.poll(() => screen.evaluate((element) => element.scrollTop)).toBe(0);
  await page.screenshot({
    path: join(output, "15-settings-section-top.png"),
    animations: "disabled",
  });
  await about.click();
  await expect(about).toHaveAttribute("aria-current", "page");
  await expect.poll(() => screen.evaluate((element) => element.scrollTop)).toBe(0);

  return {
    announcedVersion: version,
    feedFixture: "v0.11.0 notes",
    metadataSimulated: true,
    openedWithKeyboard: true,
    inlineEmphasis: true,
    sectionSwitchStartsAtTop: true,
    installationAttempted: false,
  };
}
