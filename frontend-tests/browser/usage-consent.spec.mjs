import { expect, test } from "@playwright/test";
import { button, capture, open, recorded } from "./usage-test-helpers.mjs";

const answers = (zh) => ({
  yes: zh ? "愿意，开启使用统计" : "Sure, turn on usage statistics",
  no: zh ? "不用了" : "No thanks",
});

for (const family of ["sketch", "minimal", "classic"]) {
  for (const language of ["en", "zh-CN"]) {
    const zh = language === "zh-CN";
    const { yes, no } = answers(zh);
    const label = family + " " + language;

    test(label + " Setup asks with two plain answers", async ({ page }) => {
      await open(page, { setup: true, language, family });
      const card = page.locator(".usage-consent");
      await expect(card).toBeInViewport({ ratio: 1 });
      await expect(card).toContainText(zh ? "可随时关闭" : "You can turn it off anytime");
      await expect(card.locator(".usage-faces span")).toHaveCount(6);
      await expect(card.locator(".usage-faces")).toBeInViewport({ ratio: 1 });
      await expect(button(page, zh ? "打开应用" : "Open app")).toHaveCount(0);
      await expect(button(page, yes)).toBeEnabled();
      await expect(button(page, yes)).toHaveText(zh ? "愿意" : "Sure");
      await expect(card.getByRole("heading")).toHaveText(
        zh ? "帮助改进妙影的功能和性能？" : "Help improve features and performance?",
      );
      await expect(button(page, no)).toBeEnabled();
      const [primary, secondary] = [
        await button(page, yes).boundingBox(),
        await button(page, no).boundingBox(),
      ];
      expect(secondary.height).toBe(primary.height);
      await capture(page, [family, language, "setup"].join("-"));
      await card.getByRole("button", { name: zh ? "详情" : "Details", exact: true }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await button(page, zh ? "关闭" : "Close").click();
      // Nothing is on, recorded or used up before the answer.
      expect(await recorded(page)).toEqual({ decisions: [], invitations: 0, choice: null });
    });

    test(label + " Setup fits the smallest window", async ({ page }) => {
      await open(page, { setup: true, language, family, compact: true });
      await expect(page.locator(".usage-consent")).toBeVisible();
      await expect(button(page, yes)).toBeInViewport({ ratio: 1 });
      await expect(button(page, no)).toBeInViewport({ ratio: 1 });
      const { width, hidden } = await page.locator(".wizard-content").evaluate((box) => ({
        width: document.documentElement.scrollWidth,
        hidden: box.scrollHeight - box.clientHeight,
      }));
      expect(width).toBe(560);
      expect(hidden).toBeLessThanOrEqual(1);
      await capture(page, [family, language, "setup-compact"].join("-"));
    });
  }
}

for (const enabled of [true, false]) {
  test(`Setup finishes with sharing ${enabled ? "on" : "off"}`, async ({ page }) => {
    await open(page, { setup: true });
    await button(page, enabled ? answers().yes : answers().no).click();
    await expect
      .poll(() => page.evaluate(() => window.usageTest.wizardClose))
      .toMatchObject({ modelDownloaded: true });
    expect((await recorded(page)).decisions).toEqual([enabled]);
  });
}

test("an answer that cannot be saved keeps Setup open", async ({ page }) => {
  await open(page, { setup: true });
  await page.evaluate(() => (window.usageTest.fail = true));
  await button(page, answers().yes).click();
  await expect(page.getByRole("alert")).toContainText("Couldn’t save");
  expect(await page.evaluate(() => window.usageTest.wizardClose)).toBeNull();
  await page.evaluate(() => (window.usageTest.fail = false));
  await button(page, answers().no).click();
  await expect.poll(() => page.evaluate(() => window.usageTest.wizardClose)).not.toBeNull();
  expect((await recorded(page)).decisions).toEqual([false]);
});

for (const options of [{ earlier: "on" }, { earlier: "off" }, { available: false }]) {
  test("Setup does not ask with " + JSON.stringify(options), async ({ page }) => {
    await open(page, { setup: true, ...options });
    await expect(button(page, "Open app")).toBeEnabled();
    await expect(page.locator(".usage-consent")).toHaveCount(0);
  });
}

for (const answer of [undefined, false]) {
  test(`Setup ${answer === undefined ? "closed without answering" : "declined"} determines whether Home asks`, async ({
    page,
  }) => {
    await open(page, { setup: true });
    await expect(page.locator(".usage-consent")).toBeVisible();
    if (answer === false) {
      await button(page, answers().no).click();
      await expect.poll(() => page.evaluate(() => window.usageTest.wizardClose)).not.toBeNull();
    }
    const { choice, decisions } = await recorded(page);
    expect(choice).not.toBe(true);
    expect(decisions).toEqual(answer === false ? [false] : []);
    await open(page, { earlier: answer === false ? "off" : null, seen: answer === false });
    const invite = page.locator(".invite-corner");
    if (answer === false) {
      await expect(invite).toHaveCount(0);
    } else {
      await expect(invite).toBeVisible();
      await expect.poll(async () => (await recorded(page)).invitations).toBe(1);
      await open(page, { seen: true });
      await expect(invite).toHaveCount(0);
    }
    expect((await recorded(page)).choice).not.toBe(true);
  });
}

test("a saved answer survives a failed wizard close and is not sent again", async ({ page }) => {
  await open(page, { setup: true });
  await page.evaluate(() => {
    const bridge = window.TauriBridge;
    const invoke = bridge.invoke.bind(bridge);
    let close = 0;
    bridge.invoke = (method, args) => {
      if (method === "close_engine_wizard" && ++close === 1)
        return Promise.reject("TEST_CLOSE_FAILED");
      return invoke(method, args);
    };
  });
  await button(page, answers().yes).click();
  await expect(button(page, "Open app")).toBeEnabled();
  expect((await recorded(page)).decisions).toEqual([true]);
  await button(page, "Open app").click();
  await expect
    .poll(() => page.evaluate(() => window.usageTest.wizardClose))
    .toMatchObject({ modelDownloaded: true });
  expect((await recorded(page)).decisions).toEqual([true]);
});

test("the second immediate activation cannot submit consent again", async ({ page }) => {
  await open(page, { setup: true });
  await button(page, answers().yes).evaluate((control) => {
    control.click();
    control.click();
  });
  await expect.poll(() => page.evaluate(() => window.usageTest.wizardClose)).not.toBeNull();
  expect((await recorded(page)).decisions).toEqual([true]);
});
