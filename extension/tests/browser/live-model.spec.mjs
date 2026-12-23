import { expect, line, seek, test, translate } from "./harness.mjs";

test.use({ stubTranslator: false });
test.skip(!process.env.MEOWCAL_EXTENSION_LIVE, "downloads a 37 MB model");

test("translates with the downloaded AI model", async ({ page, extension, openPopup }) => {
  await page.goto(`${extension.origin}/player.html`);
  await page.waitForFunction(() => document.querySelector("video").readyState >= 2);
  await seek(page, 27);
  const popup = await openPopup(page);
  await popup.getByRole("combobox", { name: "To" }).selectOption("zh");
  await popup.getByLabel("Downloaded AI model").check();
  await translate(popup);
  await expect(line(page)).toHaveText(/下一站.*等你/);
});
