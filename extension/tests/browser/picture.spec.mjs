// Uses the real Core to read the picture. The translation is a stand-in.
import { expect, line, plate, seek, test, translate } from "./harness.mjs";
import { realCore } from "./native-host.mjs";

test.skip(!realCore && !process.env.CI, "Set MEOWCAL_CORE to a Core program.");

test.beforeEach(async ({ page, extension }) => {
  await page.goto(`${extension.origin}/player.html?burned`);
  await page.waitForFunction(() => document.querySelector("video").readyState >= 2);
});

async function startReading(page, openPopup) {
  const popup = await openPopup(page);
  await expect(popup.getByRole("combobox", { name: "Read from" })).toHaveValue("picture");
  await popup.getByRole("combobox", { name: "Language" }).selectOption("zh-Hans");
  await translate(popup);
}

test("reads subtitles that are part of the picture", async ({ page, openPopup }) => {
  await seek(page, 2);
  await startReading(page, openPopup);
  await expect(line(page)).toHaveText("末班车九点开。");
  await seek(page, 12);
  await expect(line(page)).toHaveText("- 我落在厨房桌上了。 - 那我们得回去拿。");
  await seek(page, 5.5);
  await expect(plate(page)).toBeHidden();
});

test("keeps the translation off the text in the picture", async ({ page, openPopup }) => {
  await seek(page, 12);
  await startReading(page, openPopup);
  await expect(line(page)).toContainText("厨房");
  const video = await page.locator("video").boundingBox();
  const { y, height } = await plate(page).boundingBox();
  // The upper row of text starts at 588 of 720 pixels.
  expect(y + height).toBeLessThan(video.y + video.height * (588 / 720));
});

test("reads while the scene moves, and never shows a line over the wrong one", async ({
  page,
  openPopup,
}) => {
  test.setTimeout(60_000);
  await seek(page, 0.5);
  await startReading(page, openPopup);
  await expect(line(page)).toBeHidden();
  const seen = await page.evaluate(async () => {
    const video = document.querySelector("video");
    const host = document.querySelector("[data-meowcal-sub]");
    const shown = [];
    await video.play();
    await new Promise((resolve) => {
      const watch = () => {
        const text = host.shadowRoot.querySelector(".plate").innerText;
        if (text !== shown.at(-1)?.text) shown.push({ text, at: video.currentTime });
        if (video.currentTime > 30.8) resolve();
        else requestAnimationFrame(watch);
      };
      watch();
    });
    return shown;
  });
  const lines = seen.filter(({ text }) => text);
  expect(lines.map(({ text }) => text)).toEqual([
    "末班车九点开。",
    "你把你姐姐的信带来了吗？",
    "- 我落在厨房桌上了。\n- 那我们得回去拿。",
    "跑过去还来得及。",
    "车门要关了。",
    "我在下一站等你。",
  ]);
  for (const [index, { at }] of lines.entries()) {
    expect(at).toBeGreaterThan(index * 5 + 1 - 0.05);
    expect(at).toBeLessThan(index * 5 + 3);
  }
});

test("reads the box that the user drew, and remembers it", async ({
  page,
  extension,
  openPopup,
}) => {
  await seek(page, 2);
  const popup = await openPopup(page);
  await popup.getByRole("combobox", { name: "Language" }).selectOption("zh-Hans");
  const closed = popup.waitForEvent("close");
  await popup.getByRole("button", { name: "Draw a box" }).click();
  await closed;
  const video = await page.locator("video").boundingBox();
  const at = (x, y) => [video.x + video.width * x, video.y + video.height * y];
  await expect(page.locator("[data-meowcal-area]")).toBeVisible();
  await page.mouse.move(...at(0.1, 0.8));
  await page.mouse.down();
  await page.mouse.move(...at(0.9, 0.95), { steps: 5 });
  await page.mouse.up();
  await expect(line(page)).toHaveText("末班车九点开。");

  const [worker] = extension.context.serviceWorkers();
  const { areas } = await worker.evaluate(() => chrome.storage.local.get("areas"));
  expect(areas["127.0.0.1"].top).toBeCloseTo(0.8, 1);

  // Escape leaves everything as it was.
  const again = await openPopup(page);
  await again.getByRole("button", { name: "Draw a box" }).click();
  await expect(page.locator("[data-meowcal-area]")).toBeVisible();
  await page.bringToFront();
  await page.keyboard.press("Escape");
  await expect(page.locator("[data-meowcal-area]")).toHaveCount(0);
  await expect(line(page)).toHaveText("末班车九点开。");
});
