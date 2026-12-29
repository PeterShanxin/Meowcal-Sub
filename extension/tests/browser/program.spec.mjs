import { readdir, readFile } from "node:fs/promises";
import { expect, line, plate, seek, test, translate } from "./harness.mjs";

const openPlayer = async (page, extension, kind = "") => {
  await page.goto(`${extension.origin}/player.html${kind}`);
  await page.waitForFunction(() => document.querySelector("video").readyState >= 2);
};

test.describe("without Meowcal Sub on the computer", () => {
  test.use({ program: "nothing" });

  test("says what to install", async ({ page, extension, openPopup }) => {
    await openPlayer(page, extension);
    const popup = await openPopup(page);
    await expect(popup.getByRole("heading")).toContainText([
      "Meowcal Sub",
      "Meowcal Sub is not on this computer yet",
    ]);
    await expect(popup.getByRole("link", { name: "Get Meowcal Sub" })).toBeVisible();
    await expect(popup.getByRole("link")).toHaveCount(1);
  });
});

test.describe("before the AI model is downloaded", () => {
  test.use({ program: "missing" });

  test("points to the setup of the desktop app", async ({ page, extension, openPopup }) => {
    await openPlayer(page, extension);
    const popup = await openPopup(page);
    await expect(
      popup.getByRole("heading", { name: "The AI model is not installed yet" }),
    ).toBeVisible();
  });
});

/** The programs that run with this browser's own files. */
async function running(folder) {
  const ids = (await readdir("/proc")).filter((name) => /^\d+$/.test(name));
  const commands = await Promise.all(
    ids.map((id) => readFile(`/proc/${id}/cmdline`, "utf8").catch(() => "")),
  );
  return commands.filter(
    (command) => command.includes(folder) && /browser-host|stand-in-core/.test(command),
  ).length;
}

test.describe("while the AI model is loading", () => {
  test.use({ program: "slow" });

  test("leaves no program behind when it stops", async ({
    page,
    computer,
    extension,
    openPopup,
  }) => {
    test.skip(process.platform !== "linux", "Looks into /proc.");
    await openPlayer(page, extension);
    await translate(await openPopup(page));
    await expect(line(page)).toHaveText("Preparing…");
    await expect.poll(() => running(computer.folder)).toBeGreaterThan(1);
    const popup = await openPopup(page);
    await popup.getByRole("button", { name: "Stop" }).click();
    await expect.poll(() => running(computer.folder), { timeout: 1500 }).toBe(0);
  });
});

test("points to the desktop app in one place", async ({ page, extension, openPopup }) => {
  await openPlayer(page, extension);
  const popup = await openPopup(page);
  await expect(popup.getByRole("button", { name: "Translate" })).toBeVisible();
  const link = popup.getByRole("link", { name: "Use the desktop app" });
  await expect(link).toHaveAttribute("href", "https://meowcal.shanxin.dev/");
});

test("runs in one tab at a time", async ({ page, extension, openPopup }) => {
  await openPlayer(page, extension);
  await seek(page, 2);
  await translate(await openPopup(page));
  await expect(plate(page)).toBeVisible();

  const other = await extension.context.newPage();
  await openPlayer(other, extension, "?second");
  await seek(other, 2);
  await translate(await openPopup(other));
  await expect(line(page)).toHaveText("Translation moved to another tab.");
  await expect(plate(other)).toBeVisible();
});

test("explains a video that another site serves", async ({ page, extension, openPopup }) => {
  await openPlayer(page, extension, "?foreign");
  const popup = await openPopup(page);
  await expect(
    popup.getByRole("heading", { name: "This site keeps its picture private" }),
  ).toBeVisible();
});
