import { expect, test, type Page } from "@playwright/test";

test.describe.configure({ mode: "parallel" });

const issueUrl = "https://github.com/PeterShanxin/Meowcal-Sub/issues/482";
const title = "Moonrise at the observatory";

declare global {
  interface Window {
    feedbackCalls: string[];
    feedbackArrive?: () => void;
  }
}

/** Start the app with one confirmed report left behind. Replies after `codes` are receipts. */
async function start(page: Page, codes: string[], uiLanguage = "en") {
  await page.clock.install();
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const answers: Record<string, unknown> = {
      "/api/engine/status": { phase: "ready" },
      "/api/settings": { uiLanguage },
      "/api/ocr/languages": ["en-US"],
    };
    return route.fulfill({ json: answers[path] ?? null });
  });
  await page.addInitScript(
    ({ codes, title }) => {
      window.feedbackCalls = [];
      let bridge: typeof window.TauriBridge;
      Object.defineProperty(window, "TauriBridge", {
        configurable: true,
        get: () => bridge,
        set(value: typeof window.TauriBridge) {
          const invoke = async (command: string, args?: Record<string, unknown>) => {
            if (command === "feedback_pending") return [{ requestId: "left-behind", title }];
            if (command === "feedback_history_list") return [];
            if (command === "feedback_preview") return null;
            if (command === "plugin:opener|open_url") {
              window.feedbackCalls.push(String(args!.url));
              return undefined;
            }
            if (command === "feedback_withdraw" || command === "feedback_resume") {
              window.feedbackCalls.push(command);
              if (command === "feedback_withdraw") return undefined;
              const code = codes.shift();
              if (code === "HOLD")
                await new Promise<void>((resolve) => (window.feedbackArrive = resolve));
              else if (code) throw { code };
              return { issueNumber: 482, savedToHistory: true };
            }
            return value.invoke(command, args);
          };
          bridge = { ...value, invoke: invoke as typeof value.invoke };
        },
      });
    },
    { codes, title },
  );
  await page.goto("/");
  await expect(page.locator("#home-title")).toBeVisible();
}

const calls = (page: Page) => page.evaluate(() => window.feedbackCalls);
const message = (page: Page) => page.locator(".toast");
const offline = (tries: number) => Array<string>(tries).fill("FEEDBACK_OFFLINE");
/** Let every automatic try run and fail. */
async function exhaustTries(page: Page, text: string) {
  await expect(async () => {
    await page.clock.runFor(600_000);
    await expect(message(page)).toContainText(text, { timeout: 200 });
  }).toPass();
}

test("a report from before a restart is posted, and its issue can be opened", async ({ page }) => {
  await start(page, []);
  await expect(message(page)).toContainText("Posted as issue #482");
  await message(page).getByRole("button", { name: "Open" }).click();
  expect(await calls(page)).toEqual(["feedback_resume", issueUrl]);
  // The form stays empty.
  await page.getByRole("button", { name: "Feedback", exact: true }).click();
  await expect(page.getByLabel("Issue title")).toHaveValue("");
});

for (const width of [1080, 380]) {
  test(`a waiting report can be cancelled from its message at ${width}px`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 720 });
    await start(page, offline(8), "zh-CN");
    await expect(message(page)).toContainText("正在确认反馈是否已发布…");
    const cancel = message(page).getByRole("button", { name: "取消发布" });
    await expect(cancel).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath("waiting.png"), animations: "disabled" });
    await cancel.click();
    await expect(message(page)).toHaveCount(0);
    expect(await calls(page)).toContain("feedback_withdraw");
    const tries = async () => (await calls(page)).filter((call) => call === "feedback_resume");
    const before = await tries();
    await page.clock.runFor(1_200_000);
    expect(await tries()).toEqual(before);
  });
}

test("My feedback lists a waiting report and can cancel it", async ({ page }, info) => {
  await start(page, offline(8));
  await message(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(message(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Feedback", exact: true }).click();
  await page.getByRole("button", { name: "My feedback" }).click();
  const panel = page.getByRole("region", { name: "My feedback" });
  await expect(panel).toContainText(title);
  // The saved list has a status of its own while it loads.
  await expect(panel.getByText("Loading My feedback…")).toHaveCount(0);
  await expect(panel.getByRole("status")).toHaveText("Posting…");
  await page.screenshot({ path: info.outputPath("my-feedback.png"), animations: "disabled" });
  await panel.getByRole("button", { name: "Cancel posting" }).click();
  await expect(panel).toContainText("No feedback saved yet.");
  expect(await calls(page)).toContain("feedback_withdraw");
});

test("a cancelled report that had already arrived still shows its issue", async ({ page }) => {
  await start(page, ["FEEDBACK_OFFLINE", "HOLD"]);
  await expect(message(page)).toBeVisible();
  await page.clock.runFor(2000);
  await expect.poll(() => page.evaluate(() => !!window.feedbackArrive)).toBe(true);
  await message(page).getByRole("button", { name: "Cancel posting" }).click();
  await expect(message(page)).toHaveCount(0);
  await page.evaluate(() => window.feedbackArrive!());
  await expect(message(page)).toContainText("Posted as issue #482");
});

test("after the last try the reporter can try again or clear the report", async ({ page }) => {
  await start(page, offline(16));
  const unconfirmed = "Could not confirm whether your feedback was posted.";
  await exhaustTries(page, unconfirmed);
  expect((await calls(page)).length).toBe(8);
  // My feedback still lists it.
  await page.getByRole("button", { name: "Feedback", exact: true }).click();
  await page.getByRole("button", { name: "My feedback" }).click();
  await expect(page.getByRole("region", { name: "My feedback" })).toContainText(unconfirmed);
  await page.keyboard.press("Escape");
  const form = page.getByRole("dialog", { name: "Feedback", exact: true });
  await form.getByRole("button", { name: "Close", exact: true }).click();
  await expect(form).toBeHidden();
  await message(page).getByRole("button", { name: "Try again" }).click();
  await exhaustTries(page, unconfirmed);
  expect((await calls(page)).length).toBe(16);
  await message(page).getByRole("button", { name: "Dismiss" }).click();
  await expect(message(page)).toHaveCount(0);
  expect((await calls(page)).at(-1)).toBe("feedback_withdraw");
});

test("a rejected report ends without another automatic try", async ({ page }) => {
  await start(page, ["FEEDBACK_REJECTED"]);
  await expect(message(page)).toContainText("Could not confirm whether your feedback was posted.");
  await expect(message(page).getByRole("button", { name: "Try again" })).toHaveCount(0);
  await page.clock.runFor(1_200_000);
  expect(await calls(page)).toEqual(["feedback_resume"]);
});
