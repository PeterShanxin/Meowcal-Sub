import { crc32 } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";
import type {
  FeedbackPreview,
  FeedbackType,
  RuntimeDiagnostics,
} from "../../src/ui/feedback-model";

test.describe.configure({ mode: "parallel" });

const preview: FeedbackPreview = {
  snapshotId: "fixture-snapshot",
  receiverOrigin: "https://reports.example.test",
  version: "0.14.0",
  windows: "Windows 11 (build 26300)",
  stages: [{ stage: "translation", status: "failed", elapsedMs: 1200, code: "TRANSLATION_FAILED" }],
  materials: [
    {
      id: "words",
      kind: "translation",
      label: "Source and translation",
      text: "Moonrise at the observatory.\n天文台上空的月亮。",
    },
    { id: "folder", kind: "path", label: "Session log path", text: "C:\\fixture\\session.log" },
  ],
};

const runtimeRecord: RuntimeDiagnostics = {
  schemaVersion: 1,
  appVersion: "0.16.0",
  coreVersion: "0.3.2",
  channel: "direct",
  architecture: "arm64",
  windowsBuild: 26300,
  recognitionProfile: "automatic",
  profileChoiceOrigin: "default",
  routingOrigin: "automatic",
  requestedReader: { kind: "pack", id: "korean" },
  actualReader: { kind: "windows", id: "ko" },
  languageRegistryVersion: 3,
  sourceTag: "ko",
  targetTag: "en",
  translationBackend: "npu",
  backendReason: "accelerated",
  modelId: "fictional-model-1.8b",
  fallbackReasons: ["packMissing"],
  errorCounts: { TRANSLATION_TIMEOUT: 2 },
  latency: { recognitionMs: 42, translationMs: 310, endToEndMs: 780 },
  durationSeconds: 95,
};
const previewWithRuntime: FeedbackPreview = {
  ...preview,
  materials: [
    { id: "runtime", kind: "runtime", label: "Runtime diagnostics", runtime: runtimeRecord },
  ],
};

interface HistoryFixture {
  issueNumber: number;
  title: string;
  type: FeedbackType;
  postedAt: number;
}

const historyFixtures: HistoryFixture[] = [
  {
    issueNumber: 487,
    title:
      "Moonrise subtitles disappear when two speakers trade lines during the observatory scene",
    type: "subtitles",
    postedAt: Date.UTC(2026, 11, 6, 12),
  },
  {
    issueNumber: 461,
    title: "Keep the last subtitle a little longer",
    type: "suggestion",
    postedAt: Date.UTC(2026, 11, 3, 12),
  },
  {
    issueNumber: 432,
    title: "Text recognition misses the station sign",
    type: "ocr",
    postedAt: Date.UTC(2026, 10, 27, 12),
  },
];

declare global {
  interface Window {
    feedbackRequests: Array<{ header: Record<string, unknown>; data: number[] }>;
    feedbackPreviews: unknown[];
    feedbackOpened: string[];
    feedbackCopied: string[];
    feedbackRemoved: number[];
    feedbackReleased: string[];
    feedbackWithdrawn: string[];
    feedbackAnswer?: () => void;
  }
}

async function start(
  page: Page,
  /** Codes for the first sends. `HOLD` succeeds after `feedbackAnswer()`. Later sends succeed. */
  failures: string[] = [],
  history: { records?: HistoryFixture[]; unavailable?: boolean; openerUnavailable?: boolean } = {},
  setup: { preview?: FeedbackPreview; uiLanguage?: string } = {},
) {
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({
      json:
        path === "/api/engine/status"
          ? { phase: "ready" }
          : path === "/api/settings"
            ? { uiLanguage: setup.uiLanguage ?? "en" }
            : path === "/api/ocr/languages"
              ? ["en-US"]
              : null,
    });
  });
  await page.goto("/");
  await expect(page.locator("#home-title")).toBeVisible();
  await page.evaluate(
    ({ preview, failures, history }) => {
      const original = window.TauriBridge.invoke;
      let records = history.records ?? [];
      window.feedbackRequests = [];
      window.feedbackPreviews = [];
      window.feedbackOpened = [];
      window.feedbackCopied = [];
      window.feedbackRemoved = [];
      window.feedbackReleased = [];
      window.feedbackWithdrawn = [];
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (text: string) => {
            window.feedbackCopied.push(text);
          },
        },
      });
      window.TauriBridge.invoke = async <T>(
        command: string,
        args?: Record<string, unknown> | ArrayBuffer,
      ): Promise<T> => {
        if (command === "feedback_preview") {
          window.feedbackPreviews.push(args);
          return preview as T;
        }
        if (command === "feedback_pick_attachment") {
          const name = new TextEncoder().encode("observation.txt");
          const bytes = new Uint8Array(2 + name.length + 5);
          new DataView(bytes.buffer).setUint16(0, name.length);
          bytes.set(name, 2);
          bytes.set(new TextEncoder().encode("night"), 2 + name.length);
          return bytes.buffer as T;
        }
        if (command === "plugin:opener|open_url") {
          window.feedbackOpened.push((args as { url: string }).url);
          if (history.openerUnavailable) throw Error("Offline GitHub fixture");
          return undefined as T;
        }
        if (command === "feedback_history_list") {
          if (history.unavailable) throw Error("FEEDBACK_HISTORY_UNAVAILABLE");
          return records as T;
        }
        if (command === "feedback_history_remove") {
          const { issueNumber } = args as { issueNumber: number };
          window.feedbackRemoved.push(issueNumber);
          records = records.filter((row) => row.issueNumber !== issueNumber);
          return records as T;
        }
        if (command === "feedback_withdraw") {
          window.feedbackWithdrawn.push(...(args as { requestIds: string[] }).requestIds);
          return undefined as T;
        }
        if (command === "feedback_release") {
          window.feedbackReleased.push(...(args as { requestIds: string[] }).requestIds);
          return undefined as T;
        }
        if (command === "feedback_send") {
          const buffer = args as ArrayBuffer,
            len = new DataView(buffer).getUint32(0);
          const header = JSON.parse(new TextDecoder().decode(buffer.slice(4, 4 + len)));
          window.feedbackRequests.push({ header, data: [...new Uint8Array(buffer, 4 + len)] });
          const failure = failures[window.feedbackRequests.length - 1];
          if (failure === "HOLD")
            await new Promise<void>((resolve) => (window.feedbackAnswer = resolve));
          else if (failure) throw { code: failure };
          const issueNumber = 482;
          if (!history.unavailable) {
            records = [
              {
                issueNumber,
                title: header.publicReport.title,
                type: header.type,
                postedAt: Date.now(),
              },
              ...records,
            ];
          }
          return { issueNumber, savedToHistory: !history.unavailable } as T;
        }
        return original(command, args);
      };
    },
    { preview: setup.preview ?? preview, failures, history },
  );
}
const unconfirmedMessage =
  "Could not confirm whether your feedback was posted. Trying again will not post it twice.";
const dialog = (p: Page) => p.getByRole("dialog", { name: "Feedback", exact: true });
const confirm = (p: Page) => p.getByRole("dialog", { name: "Post this feedback?" });
async function compose(page: Page) {
  await page.getByRole("button", { name: "Feedback", exact: true }).click();
  const d = dialog(page);
  await d.getByLabel("Feedback type").selectOption("translation");
  await d.getByLabel("Issue title").fill("Moonrise at the observatory");
  await d
    .getByRole("textbox", { name: "Body", exact: true })
    .fill("The last line of the moonrise scene appears twice.\n\n");
}
async function image(page: Page, event: "drop" | "paste" = "paste") {
  await dialog(page)
    .locator("textarea")
    .evaluate(async (input, event) => {
      const canvas = document.createElement("canvas");
      canvas.width = 480;
      canvas.height = 160;
      const ctx = canvas.getContext("2d")!;
      const sky = ctx.createLinearGradient(0, 0, 480, 160);
      sky.addColorStop(0, "#152342");
      sky.addColorStop(1, "#74658c");
      ctx.fillStyle = sky;
      ctx.fillRect(0, 0, 480, 160);
      ctx.fillStyle = "#fbefd1";
      ctx.beginPath();
      ctx.arc(358, 54, 26, 0, 2 * Math.PI);
      ctx.fill();
      ctx.fillStyle = "#152334";
      ctx.beginPath();
      ctx.moveTo(0, 116);
      ctx.lineTo(109, 65);
      ctx.lineTo(250, 148);
      ctx.lineTo(410, 85);
      ctx.lineTo(480, 122);
      ctx.lineTo(480, 160);
      ctx.lineTo(0, 160);
      ctx.fill();
      ctx.fillStyle = "white";
      ctx.font = "16px sans-serif";
      ctx.fillText("The moon is rising.", 18, 142);
      const blob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!)));
      const transfer = new DataTransfer();
      transfer.items.add(new File([blob], "scene.png", { type: "image/png" }));
      input.dispatchEvent(
        event === "paste"
          ? new ClipboardEvent("paste", {
              bubbles: true,
              cancelable: true,
              clipboardData: transfer,
            })
          : new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }),
      );
    }, event);
}
async function drop(page: Page, name: string, size: number) {
  await dialog(page)
    .locator("textarea")
    .evaluate(
      (input, { name, size }) => {
        const transfer = new DataTransfer();
        transfer.items.add(
          new File([new Uint8Array(size)], name, { type: "application/octet-stream" }),
        );
        input.dispatchEvent(
          new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }),
        );
      },
      { name, size },
    );
}
const sentCount = (page: Page) => page.evaluate(() => window.feedbackRequests.length);
/** Take over time, so that retries run only when a test advances the clock. */
async function holdClock(page: Page) {
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1000);
}
/** Let every automatic retry of the current post run and fail. */
async function exhaustRetries(page: Page) {
  const alert = confirm(page).getByRole("alert");
  await expect(confirm(page).getByRole("status")).not.toBeEmpty();
  await expect(async () => {
    await page.clock.runFor(600_000);
    await expect(alert).toBeVisible({ timeout: 200 });
  }).toPass();
}
/** How often the app tries one confirmed report. */
const allTries = 8;
const lostReplies = (tries: number) => Array<string>(tries).fill("FEEDBACK_PENDING");
const offline = (tries: number) => Array<string>(tries).fill("FEEDBACK_OFFLINE");
const row = (page: Page, name: string) =>
  dialog(page).locator(".feedback-file").filter({ hasText: name });
const backgroundButton = (page: Page) =>
  confirm(page).getByRole("button", { name: "Post in background" });
const outcome = (page: Page) => page.locator(".toast");
const openFeedback = (page: Page) =>
  page.getByRole("button", { name: "Feedback", exact: true }).click();
/** Confirm the report, wait for its first try, and close the form. */
async function postInBackground(page: Page) {
  await postButton(page).click();
  await holdClock(page);
  await confirm(page).getByRole("button", { name: "Post", exact: true }).click();
  await expect(confirm(page).getByRole("status")).not.toBeEmpty();
  await backgroundButton(page).click();
  await expect(dialog(page)).toBeHidden();
}
const postButton = (page: Page) => dialog(page).getByRole("button", { name: "Post to GitHub" });

for (const uiLanguage of ["en", "zh-CN"]) {
  test(`held Ctrl+Enter needs a fresh confirmation in ${uiLanguage}`, async ({ page }, info) => {
    await start(page, [], {}, { uiLanguage });
    if (uiLanguage === "en") await compose(page);
    else {
      await page.getByRole("button", { name: "反馈", exact: true }).click();
      const form = page.getByRole("dialog", { name: "反馈", exact: true });
      await form.getByLabel("反馈类型").selectOption("subtitles");
      await form.getByLabel("问题标题").fill("字幕重复");
      await form.getByLabel("正文", { exact: true }).fill("月出时，最后一句字幕出现了两次。");
    }
    await page.locator(".feedback-send").focus();
    await page.keyboard.down("Control");
    await page.keyboard.down("Enter");
    const sheet = page.locator("dialog.feedback-confirm:modal");
    await expect(sheet).toBeVisible();
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await page.keyboard.up("Control");
    await page.screenshot({ path: info.outputPath(`${uiLanguage}.png`), animations: "disabled" });
    expect(await page.evaluate(() => window.feedbackRequests.length)).toBe(0);
    await expect(sheet).toBeVisible();
    await page.keyboard.press("Control+Enter");
    await expect(page.locator(".feedback-receipt")).toBeVisible();
    expect(await page.evaluate(() => window.feedbackRequests.length)).toBe(1);
  });
}

test("repeated review actions and edits need a fresh confirmation", async ({ page }) => {
  await start(page);
  await compose(page);
  await postButton(page).dblclick();
  const sheet = confirm(page);
  await expect(sheet).toBeVisible();
  expect(await page.evaluate(() => window.feedbackRequests.length)).toBe(0);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await dialog(page).getByLabel("Issue title").fill("A different scene");
  await expect(postButton(page)).toBeEnabled();
  await postButton(page).focus();
  await expect(postButton(page)).toBeFocused();
  await page.keyboard.down("Enter");
  await expect(sheet).toBeVisible();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(sheet).toBeVisible();
  expect(await page.evaluate(() => window.feedbackRequests.length)).toBe(0);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await dialog(page).getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog(page)).toBeHidden();
  await compose(page);
  await page.keyboard.press("Control+Enter");
  await expect(sheet).toBeVisible();
  expect(await page.evaluate(() => window.feedbackRequests.length)).toBe(0);
});
const historyButton = (page: Page) => dialog(page).getByRole("button", { name: "My feedback" });
const historyPanel = (page: Page) => dialog(page).getByRole("region", { name: "My feedback" });

test("successful feedback appears in history after reopening the dialog", async ({ page }) => {
  await page.clock.install();
  await start(page, offline(allTries));
  await compose(page);
  await postButton(page).click();
  await confirm(page).getByRole("button", { name: "Post", exact: true }).click();
  await exhaustRetries(page);
  await confirm(page).getByRole("button", { name: "Back" }).click();
  await historyButton(page).click();
  await expect(historyPanel(page).getByText("No feedback saved yet.")).toBeVisible();
  await page.keyboard.press("Escape");
  await postButton(page).click();
  await confirm(page).getByRole("button", { name: "Post", exact: true }).click();
  await expect(dialog(page).getByText("Saved to My feedback", { exact: true })).toBeVisible();
  await dialog(page).getByRole("button", { name: "Close", exact: true }).click();
  await page.getByRole("button", { name: "Feedback", exact: true }).click();
  await historyButton(page).click();
  const record = historyPanel(page).getByRole("listitem");
  await expect(record).toContainText("#482");
  await expect(record).toContainText("Moonrise at the observatory");
  await expect(record).toContainText("Translation quality");
  await expect(record).not.toContainText("The last line");
});

test("a GitHub link failure does not discard a confirmed issue", async ({ page }) => {
  await start(page, [], { openerUnavailable: true });
  await compose(page);
  await postButton(page).click();
  await confirm(page).getByRole("button", { name: "Post", exact: true }).click();
  await expect(dialog(page).getByText("Posted as issue #482")).toBeVisible();
  await historyButton(page).click();
  const panel = historyPanel(page);
  await panel.getByRole("button", { name: "Open", exact: true }).click();
  await expect(panel.getByRole("alert")).toHaveText("Could not open the link.");
  await expect(panel.getByRole("listitem")).toContainText("#482");
  await expect.poll(() => page.evaluate(() => window.feedbackRequests.length)).toBe(1);
});

test("a history storage error leaves the posted issue receipt available", async ({ page }) => {
  await start(page, [], { unavailable: true });
  await compose(page);
  await postButton(page).click();
  await confirm(page).getByRole("button", { name: "Post", exact: true }).click();
  await expect(dialog(page).getByText("Posted as issue #482")).toBeVisible();
  await expect(dialog(page).getByText("Could not save to My feedback.")).toBeVisible();
  await historyButton(page).click();
  await expect(historyPanel(page).getByRole("alert")).toHaveText("Could not load My feedback.");
  await expect(historyPanel(page).getByText("No feedback saved yet.")).toHaveCount(0);
});

test("opens and copies an issue, then removes only its local record", async ({ page }, info) => {
  const issueUrl = "https://github.com/PeterShanxin/Meowcal-Sub/issues/487";
  await start(page, [], { records: historyFixtures.slice(0, 1) });
  await page.getByRole("button", { name: "Feedback", exact: true }).click();
  await historyButton(page).click();
  const panel = historyPanel(page);
  await panel.getByRole("button", { name: "Open", exact: true }).click();
  await expect.poll(() => page.evaluate(() => window.feedbackOpened)).toEqual([issueUrl]);
  await panel.getByRole("button", { name: "Copy link" }).click();
  await expect(panel.getByRole("button", { name: "Copied" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.feedbackCopied)).toEqual([issueUrl]);
  await panel.getByRole("button", { name: "Remove from list" }).click();
  await expect(panel.getByText("No feedback saved yet.")).toBeVisible();
  await expect(historyButton(page)).toBeFocused();
  await expect.poll(() => page.evaluate(() => window.feedbackRemoved)).toEqual([487]);
  await historyButton(page).click();
  await historyButton(page).click();
  await expect(panel.getByText("No feedback saved yet.")).toBeVisible();
  await page.screenshot({ path: info.outputPath("history-empty.png"), animations: "disabled" });
});

for (const width of [1080, 380]) {
  test(`feedback history fits at ${width}px and returns focus on Escape`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height: 800 });
    await start(page, [], { records: historyFixtures });
    await page.getByRole("button", { name: "Feedback", exact: true }).click();
    const trigger = historyButton(page);
    const panel = historyPanel(page);
    await dialog(page).getByRole("button", { name: "Close", exact: true }).focus();
    await page.keyboard.press("Shift+Tab");
    await expect(trigger).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(panel.getByRole("listitem")).toHaveCount(3);
    await expect(panel.locator(".feedback-history-title span")).toHaveText([
      "#487",
      "#461",
      "#432",
    ]);
    await expect(panel.getByText("Saved on this computer only")).toBeVisible();
    const expectedDate = await page.evaluate(
      (postedAt) => new Intl.DateTimeFormat("en", { dateStyle: "medium" }).format(postedAt),
      historyFixtures[0].postedAt,
    );
    await expect(panel.locator("time").first()).toHaveText(expectedDate);
    const bounds = (await panel.boundingBox())!;
    const header = (await dialog(page).locator(".feedback-header").boundingBox())!;
    expect(bounds.x).toBeGreaterThanOrEqual(header.x);
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(header.x + header.width);
    expect(bounds.y).toBeGreaterThanOrEqual(header.y + header.height);
    expect(await panel.evaluate((element) => element.scrollWidth)).toBeLessThanOrEqual(
      await panel.evaluate((element) => element.clientWidth),
    );
    const truncated = await panel
      .locator("strong")
      .first()
      .evaluate(
        (title) =>
          title.scrollWidth > title.clientWidth &&
          getComputedStyle(title).textOverflow === "ellipsis",
      );
    expect(truncated).toBe(true);
    await page.screenshot({
      path: info.outputPath(width === 380 ? "history-narrow.png" : "history-wide.png"),
      animations: "disabled",
    });
    await page.keyboard.press("Tab");
    await expect(panel.getByRole("button", { name: "Open", exact: true }).first()).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(panel).toBeHidden();
    await expect(trigger).toBeFocused();
    await expect(dialog(page)).toBeVisible();
  });
}

test("task list items preview as checkboxes without bullets", async ({ page }) => {
  await start(page);
  await compose(page);
  await dialog(page)
    .getByLabel("Body", { exact: true })
    .fill("- [ ] Restarted the app\n- [x] Reinstalled");
  const items = dialog(page).locator(".feedback-preview li");
  await expect(items.getByRole("checkbox")).toHaveCount(2);
  await expect(items.getByRole("checkbox").nth(1)).toBeChecked();
  expect(
    await items.evaluateAll((li) => li.map((el) => getComputedStyle(el).listStyleType)),
  ).toEqual(["none", "none"]);
});

for (const narrow of [false, true]) {
  const size = narrow ? "narrow" : "wide";
  test(`${size} composer previews inline images and attachment visibility through to a receipt`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width: narrow ? 380 : 1080, height: narrow ? 820 : 800 });
    const shot = async (name: string) =>
      page.screenshot({ path: info.outputPath(`${size}-${name}.png`), animations: "disabled" });
    await page.clock.install();
    await start(page, lostReplies(allTries));
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    const entry = page.getByRole("button", { name: "Feedback", exact: true });
    await entry.click();
    await expect(dialog(page).getByText("Add attachment")).toBeVisible();
    await shot("empty");
    await dialog(page).getByRole("button", { name: "Close", exact: true }).click();
    await expect(entry).toBeFocused();
    await compose(page);
    const d = dialog(page),
      body = d.getByLabel("Body", { exact: true }),
      pub = d.locator(".feedback-preview");
    await body.evaluate((el) => (el as HTMLTextAreaElement).setSelectionRange(0, 13));
    await d.getByRole("button", { name: "Bold (Ctrl+B)", exact: true }).click();
    await expect(body).toHaveValue(/^\*\*The last line\*\*/);
    await body.press("Control+End");
    await image(page);
    await expect(body).toHaveValue(/!\[Screenshot 1\]\(attachment:0\)$/);
    if (narrow) await d.getByRole("button", { name: "Preview", exact: true }).click();
    await expect(pub.locator("strong")).toHaveText("The last line");
    await expect(pub.getByRole("img", { name: "Screenshot 1" })).toBeVisible();
    await shot("paste");
    if (narrow) await d.getByRole("button", { name: "Write", exact: true }).click();
    await d.getByRole("button", { name: "Add attachment" }).click();
    await expect(row(page, "observation.txt").getByRole("switch")).toBeChecked();
    await row(page, "observation.txt").getByRole("switch").uncheck();
    await expect(row(page, "observation.txt")).toContainText("Public (anyone can download)");
    await drop(page, "session-notes.txt", 18);
    await expect(row(page, "session-notes.txt").getByRole("switch")).toBeChecked();
    await d.getByLabel("Include app and Windows version").check();
    await shot("attachments");
    await d.getByText("Suggested diagnostics").click();
    await expect(d.getByLabel("Source and translation")).not.toBeChecked();
    await d.getByLabel("Source and translation").check();
    await expect(row(page, "Source and translation")).toContainText("Always encrypted");
    await expect(row(page, "Source and translation").getByRole("switch")).toHaveCount(0);
    const writeHeight = (await d.boundingBox())!.height;
    if (narrow) await d.getByRole("button", { name: "Preview", exact: true }).click();
    expect((await d.boundingBox())!.height).toBe(writeHeight);
    await expect(pub).toContainText("observation.txt");
    await expect(pub).not.toContainText("session-notes.txt");
    await expect(pub).not.toContainText("天文台");
    await expect(pub).toContainText("0.14.0");
    await expect(pub).toContainText("Encrypted for maintainers only: 2");
    await postButton(page).focus();
    await page.keyboard.press("Control+Enter");
    const c = confirm(page);
    await expect(c).toContainText("Your title and body will be public on GitHub.");
    await expect(c).toContainText("1 image");
    await expect(c).toContainText("1 file");
    await expect(c).toContainText("Encrypted for maintainers only: 2");
    await shot("confirm");
    const heights = await c
      .locator("footer button")
      .evaluateAll((buttons) => buttons.map((b) => b.getBoundingClientRect().height));
    expect(heights).toEqual([heights[1], heights[1]]);
    await c.getByRole("button", { name: "Cancel" }).click();
    await postButton(page).click();
    await c.getByRole("button", { name: "Post", exact: true }).click();
    await expect(c.getByRole("status")).toHaveText("Checking whether your feedback was posted…");
    await expect(c.getByRole("button", { name: "Checking…" })).toBeDisabled();
    await shot("checking");
    await exhaustRetries(page);
    await expect(c.getByRole("alert")).toHaveText(unconfirmedMessage);
    await expect(c.getByRole("button", { name: "Try again" })).toBeFocused();
    await shot("unconfirmed");
    await c.getByRole("button", { name: "Try again" }).click();
    await expect(d.getByText("Posted as issue #482")).toBeVisible();
    await expect(postButton(page)).toBeDisabled();
    await shot("success");
    await d.getByRole("button", { name: "Open", exact: true }).click();
    await d.getByRole("button", { name: "Copy link" }).click();
    await expect(d.getByRole("button", { name: "Copied" })).toBeVisible();
    const result = await page.evaluate(() => ({
      requests: window.feedbackRequests,
      opened: window.feedbackOpened,
      copied: window.feedbackCopied,
    }));
    expect(result.requests).toHaveLength(allTries + 1);
    for (const request of result.requests) expect(request).toEqual(result.requests[0]);
    expect(result.requests[0].header).toMatchObject({
      materialIds: ["words"],
      files: [{ name: "screenshot-1.png", type: "image/png" }, { name: "observation.txt" }],
      privateFiles: [{ name: "session-notes.txt" }],
      publicReport: { title: "Moonrise at the observatory", basic: true },
    });
    expect(result.opened).toEqual(["https://github.com/PeterShanxin/Meowcal-Sub/issues/482"]);
    expect(result.copied).toEqual(result.opened);
  });
}

test("removed inline images stay local and remaining references are renumbered", async ({
  page,
}) => {
  await start(page);
  await compose(page);
  const d = dialog(page);
  const body = d.getByLabel("Body", { exact: true });
  await body.fill("Before after");
  await body.evaluate((el) => (el as HTMLTextAreaElement).setSelectionRange(7, 7));
  await image(page);
  await expect(body).toHaveValue("Before ![Screenshot 1](attachment:0)after");
  await body.press("Control+End");
  await image(page, "drop");
  await expect(d.locator(".feedback-inline-image")).toHaveCount(2);
  await d.getByRole("button", { name: "Remove image" }).first().click();
  await expect(body).toHaveValue("Before after![Screenshot 2](attachment:1)");
  await postButton(page).click();
  await confirm(page).getByRole("button", { name: "Post", exact: true }).click();
  await expect(d.getByText("Posted as issue #482")).toBeVisible();
  const { header } = await page.evaluate(() => window.feedbackRequests[0]);
  expect(header.description).toBe("Before after![Screenshot 2](attachment:0)");
  expect(header.files).toEqual([
    { name: "screenshot-2.png", type: "image/png", size: expect.any(Number) },
  ]);
});

test("body HTML is inert and preview links open via the external opener", async ({ page }) => {
  await start(page);
  await compose(page);
  const d = dialog(page);
  await d
    .getByLabel("Body", { exact: true })
    .fill(
      '<img src=x onerror="document.title=1">\n\n[Orbit](https://example.org/orbit)\n\n[unsafe](javascript:void(0))',
    );
  const pub = d.locator(".feedback-markdown");
  await expect(pub).toContainText("<img src=x");
  await expect(pub.locator("img,script,[onerror]")).toHaveCount(0);
  await expect(pub.getByRole("link")).toHaveCount(1);
  const local = page.url();
  await pub.getByRole("link", { name: "Orbit" }).click();
  expect(page.url()).toBe(local);
  expect(await page.evaluate(() => window.feedbackOpened)).toEqual(["https://example.org/orbit"]);
});

test("size, count and reference limits keep the draft editable", async ({ page }) => {
  await start(page);
  await compose(page);
  const d = dialog(page),
    alert = d.getByRole("alert");
  await drop(page, "large.bin", (10 << 20) + 1);
  await row(page, "large.bin").getByRole("switch").click();
  await expect(alert).toContainText("10 MiB");
  await expect(row(page, "large.bin").getByRole("switch")).toBeChecked();
  await drop(page, "another.bin", 6 << 20);
  await expect(alert).toContainText("16 MiB");
  await d.getByRole("button", { name: "Remove large.bin" }).click();
  for (let i = 0; i < 9; i++) {
    const name = `file-${i}.bin`;
    await drop(page, name, 1);
    await row(page, name).getByRole("switch").click();
    if (i < 8) await expect(row(page, name)).toContainText("anyone can download");
  }
  await expect(alert).toContainText("8 public files");
  await d.getByLabel("Body", { exact: true }).fill("![missing](attachment:1000)");
  await postButton(page).click();
  await expect(alert).toContainText("missing or private");
  await expect(confirm(page)).toHaveCount(0);
});

test("a capture error starts a fresh draft after an invalid body", async ({ page }) => {
  await start(page);
  await compose(page);
  const d = dialog(page);
  await d.getByLabel("Body", { exact: true }).fill("   ");
  await postButton(page).click();
  await expect(d.getByLabel("Body", { exact: true })).toBeFocused();
  await d.getByRole("button", { name: "Close", exact: true }).click();
  await page.evaluate(() =>
    window.TauriBridge.event.emit("capture-status", {
      isError: true,
      message: "Screen capture failed",
      faultCode: "CAPTURE_FAILED",
      feedbackToken: "17/5",
    }),
  );
  await page.getByRole("button", { name: "Report error" }).click();
  await expect(d.getByLabel("Feedback type")).toHaveValue("error");
  expect(await page.evaluate(() => window.feedbackPreviews.at(-1))).toEqual({
    faultCode: "CAPTURE_FAILED",
    faultToken: "17/5",
  });
  await d.getByLabel("Issue title").fill("Capture failure");
  await d.getByLabel("Body", { exact: true }).fill("The fictional scene froze.");
  await postButton(page).click();
  await expect(confirm(page)).toBeVisible();
});

test("removing a repeated image preserves its other references and code examples", async ({
  page,
}) => {
  await start(page);
  await compose(page);
  const d = dialog(page),
    body = d.getByLabel("Body", { exact: true });
  await image(page);
  await expect(d.locator(".feedback-inline-image")).toHaveCount(1);
  const ref = "![Screenshot 1](attachment:0)";
  await body.fill("`" + ref + "`\n\nFirst " + ref + "\n\nSecond " + ref);
  await expect(d.locator(".feedback-inline-image")).toHaveCount(2);
  await d.getByRole("button", { name: "Remove image" }).nth(1).click();
  await expect(body).toHaveValue("`" + ref + "`\n\nFirst " + ref + "\n\nSecond ");
});

test("keyboard formatting preserves selected words, and editing after a failed post starts a new request", async ({
  page,
}) => {
  await page.clock.install();
  await start(page, offline(allTries));
  await compose(page);
  const d = dialog(page),
    body = d.getByLabel("Body", { exact: true });
  for (const [key, expected] of [
    ["b", "**Moon**"],
    ["i", "_Moon_"],
    ["k", "[Moon](https://)"],
  ]) {
    await body.fill("Moon");
    await body.press("Control+a");
    await body.press("Control+" + key);
    await expect(body).toHaveValue(expected);
  }
  await postButton(page).click();
  await confirm(page).getByRole("button", { name: "Post", exact: true }).click();
  await exhaustRetries(page);
  await confirm(page).getByRole("button", { name: "Back" }).click();
  await body.fill("A clearer description.");
  await postButton(page).click();
  await confirm(page).getByRole("button", { name: "Post", exact: true }).click();
  await expect(d.getByText("Posted as issue #482")).toBeVisible();
  await expect(d.locator(".feedback-receipt")).toBeFocused();
  const ids = await page.evaluate(() => window.feedbackRequests.map((r) => r.header.requestId));
  expect(ids[allTries]).not.toEqual(ids[0]);
  expect(new Set(ids).size).toBe(2);
});

test("public attachment total includes every file", async ({ page }) => {
  await start(page);
  await compose(page);
  for (const [i, size] of [10 << 20, 10 << 20, 1].entries()) {
    const name = "part-" + i + ".bin";
    await drop(page, name, size);
    await row(page, name).getByRole("switch").click();
    if (i < 2) await expect(row(page, name)).toContainText("anyone can download");
  }
  await expect(dialog(page).getByRole("alert")).toContainText("20 MiB");
  await expect(row(page, "part-2.bin").getByRole("switch")).toBeChecked();
});

test("sharing an attached image strips PNG metadata and encrypting preserves the original", async ({
  page,
}) => {
  await start(page);
  await compose(page);
  const d = dialog(page);
  const clean = Buffer.from(
    await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 8;
      canvas.height = 6;
      return canvas.toDataURL().split(",")[1];
    }),
    "base64",
  );
  const text = Buffer.from("Comment\0fictional-metadata");
  const chunk = Buffer.alloc(12 + text.length);
  chunk.writeUInt32BE(text.length);
  chunk.write("tEXt", 4);
  text.copy(chunk, 8);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  const original = Buffer.concat([clean.subarray(0, -12), chunk, clean.subarray(-12)]);
  for (const name of ["public.png", "private.png"]) {
    await d.locator(".feedback-attachments").evaluate(
      (section, { data, name }) => {
        const transfer = new DataTransfer();
        transfer.items.add(new File([new Uint8Array(data)], name, { type: "image/png" }));
        section.dispatchEvent(
          new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }),
        );
      },
      { data: [...original], name },
    );
    await expect(row(page, name).getByRole("switch")).toBeChecked();
    if (name === "public.png") {
      await row(page, name).getByRole("switch").uncheck();
      await expect(row(page, name)).toContainText("anyone can download");
    }
  }
  await postButton(page).click();
  await confirm(page).getByRole("button", { name: "Post", exact: true }).click();
  await expect(d.getByText("Posted as issue #482")).toBeVisible();
  const sent = await page.evaluate(() => window.feedbackRequests[0]);
  const publicSize = (sent.header.files as { size: number }[])[0].size;
  const data = Buffer.from(sent.data);
  expect(data.subarray(0, 8)).toEqual(clean.subarray(0, 8));
  expect(data.subarray(0, publicSize).includes("fictional-metadata")).toBe(false);
  expect(data.subarray(publicSize)).toEqual(original);
});

const longBodyMessage =
  "The GitHub issue would exceed 65,536 characters. Shorten the body or remove public files.";

for (const [filename, stem, encodedStem, labelStem] of [
  ["ASCII", "a".repeat(116), "a".repeat(116), "a".repeat(116)],
  ["Chinese", "星".repeat(24), "%E6%98%9F".repeat(24), "星".repeat(24)],
  [
    "parentheses and spaces",
    "frame (1) ".repeat(11) + "frame",
    "frame%20%281%29%20".repeat(11) + "frame",
    "frame \\(1\\) ".repeat(11) + "frame",
  ],
]) {
  test(`receiver limit counts the complete expanded issue for ${filename} filenames`, async ({
    page,
  }) => {
    await start(page);
    await compose(page);
    const d = dialog(page),
      body = d.getByLabel("Body", { exact: true });
    const name = stem + ".bin";
    await drop(page, name, 3);
    await row(page, name).getByRole("switch").uncheck();
    await expect(row(page, name)).toContainText("Public (anyone can download)");
    await drop(page, "private.txt", 2);
    await expect(row(page, "private.txt").getByRole("switch")).toBeChecked();
    await d.getByLabel("Include app and Windows version").check();
    const url = preview.receiverOrigin + "/v1/files/" + "a".repeat(32) + "/" + encodedStem + ".bin";
    const sourceLink = "![図](attachment:0)";
    const issueLink = "![図](" + url + ")";
    const suffix = [
      "- [" + labelStem + "\\.bin](" + url + ") (3 bytes)",
      "App version: `0.14.0` · Windows 11 (build 26300)",
      "[Encrypted diagnostics (maintainers only)](https://github.com/PeterShanxin/Meowcal-Sub/actions/workflows/open-feedback.yml) (1 item)",
      "Feedback reference: `" + "0".repeat(36) + "`",
    ].join("\n\n");
    const room = 65536 - [...suffix].length - 2;
    const n = Math.floor(room / [...issueLink].length);
    const exact = sourceLink.repeat(n) + "🌙".repeat(room - n * [...issueLink].length);
    await body.fill(exact);
    await postButton(page).click();
    await expect(confirm(page)).toBeVisible();
    await confirm(page).getByRole("button", { name: "Cancel" }).click();
    await body.fill(exact + "🌙");
    await postButton(page).click();
    await expect(d.getByRole("alert")).toHaveText(longBodyMessage);
    await expect(confirm(page)).toHaveCount(0);
    expect(await page.evaluate(() => window.feedbackRequests)).toHaveLength(0);
    await d.getByLabel("Include app and Windows version").uncheck();
    await postButton(page).click();
    await expect(confirm(page)).toBeVisible();
  });
}

for (const [code, message] of [
  [
    "FEEDBACK_DRAFT_CHANGED",
    "This report does not match its earlier upload. Try again to post it as a new one.",
  ],
  ["FEEDBACK_DRAFT_EXPIRED", "The earlier upload expired and was not posted. Try again."],
]) {
  test(`receiver ${code} uses a fresh request ID on the next try`, async ({ page }) => {
    await start(page, [code]);
    await compose(page);
    await postButton(page).click();
    const c = confirm(page),
      post = c.getByRole("button", { name: "Post", exact: true });
    await post.click();
    await expect.soft(c.getByRole("alert")).toHaveText(message);
    await c.getByRole("button", { name: "Try again" }).click();
    await expect(dialog(page).getByText("Posted as issue #482")).toBeVisible();
    const [first, second] = await page.evaluate(() => window.feedbackRequests.map((r) => r.header));
    expect(second.requestId).not.toEqual(first.requestId);
    expect({ ...second, requestId: first.requestId }).toEqual(first);
  });
}

test("receiver body rejection explains how to shorten the draft", async ({ page }) => {
  await start(page, ["FEEDBACK_BODY_TOO_LONG"]);
  await compose(page);
  await postButton(page).click();
  await confirm(page).getByRole("button", { name: "Post", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(longBodyMessage);
  expect(await sentCount(page)).toBe(1);
  await expect(confirm(page).getByRole("button")).toHaveText(["Back"]);
  await expect(confirm(page).getByRole("button", { name: "Back" })).toBeFocused();
});

test("a short interruption ends in a receipt without an error", async ({ page }, info) => {
  await page.clock.install();
  await start(page, offline(1));
  await compose(page);
  await postButton(page).click();
  await holdClock(page);
  const c = confirm(page);
  await c.getByRole("button", { name: "Post", exact: true }).click();
  await expect(c.getByRole("status")).toHaveText("Not posted yet. Trying again…");
  await expect(backgroundButton(page)).toBeFocused();
  await expect(c.getByRole("alert")).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("retrying.png"), animations: "disabled" });
  await page.clock.runFor(2000);
  await expect(dialog(page).getByText("Posted as issue #482")).toBeVisible();
  const [first, second] = await page.evaluate(() => window.feedbackRequests);
  expect(second).toEqual(first);
});

test("an unconfirmed post keeps its report when the draft changes and changes back", async ({
  page,
}) => {
  await page.clock.install();
  await start(page, lostReplies(allTries));
  await compose(page);
  await postButton(page).click();
  const c = confirm(page);
  await c.getByRole("button", { name: "Post", exact: true }).click();
  await exhaustRetries(page);
  await expect(c.getByRole("alert")).toHaveText(unconfirmedMessage);
  await c.getByRole("button", { name: "Back" }).click();
  await expect(postButton(page)).toBeFocused();
  const title = dialog(page).getByLabel("Issue title");
  await title.fill("A revised title");
  await postButton(page).click();
  await expect(c.getByRole("button", { name: "Post", exact: true })).toBeVisible();
  await expect(c.getByRole("alert")).toHaveCount(0);
  await c.getByRole("button", { name: "Cancel" }).click();
  await title.fill("Moonrise at the observatory");
  await postButton(page).click();
  await expect(c.getByRole("alert")).toHaveText(unconfirmedMessage);
  await c.getByRole("button", { name: "Try again" }).click();
  await expect(dialog(page).getByText("Posted as issue #482")).toBeVisible();
  const requests = await page.evaluate(() => window.feedbackRequests);
  expect(requests).toHaveLength(allTries + 1);
  expect(requests.at(-1)).toEqual(requests[0]);
});

test("feedback that was not confirmed is gone once the form closes", async ({ page }) => {
  await start(page);
  await compose(page);
  await drop(page, "notes.bin", 3);
  await expect(row(page, "notes.bin")).toBeVisible();
  // The confirmation was open, but nobody chose Post.
  await postButton(page).click();
  await confirm(page).getByRole("button", { name: "Cancel" }).click();
  await dialog(page).getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog(page)).toBeHidden();
  await openFeedback(page);
  const d = dialog(page);
  await expect(d.getByLabel("Feedback type")).toHaveValue("");
  await expect(d.getByLabel("Issue title")).toHaveValue("");
  await expect(d.getByLabel("Body", { exact: true })).toHaveValue("");
  await expect(row(page, "notes.bin")).toHaveCount(0);
  await expect(outcome(page)).toHaveCount(0);
  expect(await sentCount(page)).toBe(0);
});

test("a confirmed report goes on after its form closed and creates one issue", async ({
  page,
}, info) => {
  await page.clock.install();
  await start(page, [...offline(4), ...lostReplies(1)]);
  await compose(page);
  await drop(page, "notes.bin", 3);
  await expect(row(page, "notes.bin")).toBeVisible();
  await postInBackground(page);
  await expect(outcome(page)).toHaveCount(0);

  // The next form is empty and can be used meanwhile.
  await openFeedback(page);
  const title = dialog(page).getByLabel("Issue title");
  await expect(title).toHaveValue("");
  await title.fill("Another report");
  await expect(async () => {
    await page.clock.runFor(120_000);
    expect(await sentCount(page)).toBe(6);
  }).toPass();
  await expect(title).toHaveValue("Another report");
  await dialog(page).getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog(page)).toBeHidden();

  await expect(outcome(page)).toContainText("Posted as issue #482");
  await page.screenshot({ path: info.outputPath("background-posted.png"), animations: "disabled" });
  await page.clock.runFor(1_200_000);
  const requests = await page.evaluate(() => window.feedbackRequests);
  expect(requests).toEqual(Array(6).fill(requests[0]));
  expect(requests[0].header.publicReport).toMatchObject({ title: "Moonrise at the observatory" });

  expect(await page.evaluate(() => window.feedbackReleased)).toEqual([]);
  await outcome(page).getByRole("button", { name: "View" }).click();
  await expect(outcome(page)).toHaveCount(0);
  await expect(dialog(page).locator(".feedback-receipt")).toContainText("Posted as issue #482");
  await expect(title).toHaveValue("Moonrise at the observatory");
  await expect(postButton(page)).toBeDisabled();
  await dialog(page).getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog(page)).toBeHidden();
  await openFeedback(page);
  await expect(title).toHaveValue("");
});

for (const [failures, message, answer] of [
  [
    offline(allTries),
    "Your feedback could not be posted.",
    "Your feedback has not been posted. Check your connection, then try again.",
  ],
  [
    lostReplies(allTries),
    "Could not confirm whether your feedback was posted.",
    unconfirmedMessage,
  ],
] as const) {
  test(`background posting ends with: ${message}`, async ({ page }) => {
    await page.clock.install();
    await start(page, [...failures]);
    await compose(page);
    await postInBackground(page);
    await expect(async () => {
      await page.clock.runFor(600_000);
      await expect(outcome(page)).toContainText(message, { timeout: 200 });
    }).toPass();
    expect(await sentCount(page)).toBe(allTries);
    await outcome(page).getByRole("button", { name: "View" }).click();
    const c = confirm(page);
    await expect(c.getByRole("alert")).toHaveText(answer);
    await c.getByRole("button", { name: "Try again" }).click();
    await expect(dialog(page).getByText("Posted as issue #482")).toBeVisible();
    const requests = await page.evaluate(() => window.feedbackRequests);
    expect(requests).toEqual(Array(allTries + 1).fill(requests[0]));
  });
}

test("a dismissed failure clears its report", async ({ page }) => {
  await page.clock.install();
  await start(page, ["FEEDBACK_OFFLINE", "FEEDBACK_REJECTED"]);
  await compose(page);
  await postInBackground(page);
  await page.clock.runFor(2000);
  await expect(outcome(page)).toContainText("Your feedback could not be posted.");
  const released = () => page.evaluate(() => window.feedbackReleased);
  // The report can still be sent again until its message is dismissed.
  expect(await released()).toEqual([]);
  const withdrawn = () => page.evaluate(() => window.feedbackWithdrawn);
  expect(await withdrawn()).toEqual([]);
  await outcome(page).getByRole("button", { name: "Dismiss" }).click();
  const [sent] = await page.evaluate(() => window.feedbackRequests);
  expect(await released()).toEqual([sent.header.requestId]);
  expect(await withdrawn()).toEqual([sent.header.requestId]);
  await expect(outcome(page)).toHaveCount(0);
  await openFeedback(page);
  await expect(dialog(page).getByLabel("Issue title")).toHaveValue("");
  await page.clock.runFor(1_200_000);
  expect(await sentCount(page)).toBe(2);
});

test("a report is withdrawn when its reporter goes back to the form", async ({ page }) => {
  await start(page, ["FEEDBACK_RATE_LIMITED"]);
  await compose(page);
  await postButton(page).click();
  const c = confirm(page);
  await c.getByRole("button", { name: "Post", exact: true }).click();
  await expect(c.getByRole("alert")).toBeVisible();
  expect(await page.evaluate(() => window.feedbackWithdrawn)).toEqual([]);
  await c.getByRole("button", { name: "Back" }).click();
  const [sent] = await page.evaluate(() => window.feedbackRequests);
  expect(await page.evaluate(() => window.feedbackWithdrawn)).toEqual([sent.header.requestId]);
});

test("My feedback can cancel a report whose form was closed", async ({ page }) => {
  await page.clock.install();
  await start(page, offline(allTries));
  await compose(page);
  await postInBackground(page);
  await openFeedback(page);
  await historyButton(page).click();
  await expect(historyPanel(page)).toContainText("Moonrise at the observatory");
  await historyPanel(page).getByRole("button", { name: "Cancel posting" }).click();
  await expect(historyPanel(page)).toContainText("No feedback saved yet.");
  const sent = await sentCount(page);
  await page.clock.runFor(1_200_000);
  expect(await sentCount(page)).toBe(sent);
  await expect(outcome(page)).toHaveCount(0);
});

test("adding the same file again keeps the same report", async ({ page }) => {
  await start(page, ["FEEDBACK_RATE_LIMITED"]);
  await compose(page);
  await drop(page, "notes.bin", 3);
  await postButton(page).click();
  const c = confirm(page);
  await c.getByRole("button", { name: "Post", exact: true }).click();
  await expect(c.getByRole("alert")).toBeVisible();
  await c.getByRole("button", { name: "Back" }).click();
  await dialog(page).getByRole("button", { name: "Remove notes.bin" }).click();
  await drop(page, "notes.bin", 3);
  await expect(row(page, "notes.bin")).toBeVisible();
  await postButton(page).click();
  await c.getByRole("button", { name: "Post", exact: true }).click();
  await expect(dialog(page).getByText("Posted as issue #482")).toBeVisible();
  const [first, second] = await page.evaluate(() => window.feedbackRequests);
  expect(second).toEqual(first);
});

test("Escape leaves a post in the background", async ({ page }) => {
  await start(page, ["HOLD"]);
  await compose(page);
  await postButton(page).click();
  // The empty status line must not add space below the last line.
  const body = confirm(page).locator(".feedback-confirm-body");
  const spaceBelow = () =>
    body.evaluate(
      (el) => el.getBoundingClientRect().bottom - el.children[0].getBoundingClientRect().bottom,
    );
  await expect.poll(spaceBelow).toBeCloseTo(18, 0);
  await confirm(page).getByRole("button", { name: "Post", exact: true }).click();
  await expect.poll(() => sentCount(page)).toBe(1);
  expect(await spaceBelow()).toBeCloseTo(18, 0);
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toBeHidden();
  await expect(page.getByRole("button", { name: "Feedback", exact: true })).toBeFocused();
  await page.evaluate(() => window.feedbackAnswer!());
  await expect(outcome(page)).toContainText("Posted as issue #482");
  expect(await sentCount(page)).toBe(1);
});

for (const width of [1080, 380]) {
  test(`background posting fits in Chinese at ${width}px`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 720 });
    await page.clock.install();
    await start(page, lostReplies(allTries), {}, { uiLanguage: "zh-CN" });
    const shoot = (name: string) =>
      page.screenshot({ path: info.outputPath(`${name}-${width}.png`), animations: "disabled" });
    await page.getByRole("button", { name: "反馈", exact: true }).click();
    const form = page.getByRole("dialog", { name: "反馈", exact: true });
    await form.getByLabel("反馈类型").selectOption("subtitles");
    await form.getByLabel("问题标题").fill("月出那一幕的最后一句字幕出现两次");
    await form.getByLabel("正文", { exact: true }).fill("天文台的角色换人说话时，最后一句会重复。");
    await form.getByRole("button", { name: "发布到 GitHub" }).click();
    const sheet = page.getByRole("dialog", { name: "发布这条反馈？" });
    await holdClock(page);
    await sheet.getByRole("button", { name: "发布", exact: true }).click();
    await expect(sheet.getByRole("status")).toHaveText("正在确认反馈是否已发布…");
    await shoot("posting");
    await sheet.getByRole("button", { name: "后台发布" }).click();
    await expect(form).toBeHidden();
    const message = page.locator(".toast");
    await expect(async () => {
      await page.clock.runFor(600_000);
      await expect(message).toContainText("未能确认反馈是否已发布。", { timeout: 200 });
    }).toPass();
    expect(await message.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
    await shoot("outcome");
    await message.getByRole("button", { name: "查看" }).click();
    await expect(sheet.getByRole("alert")).toHaveText("未能确认反馈是否已发布。重试不会重复发布。");
    await shoot("resumed");
  });
}

test("receiver mentions match in URLs, titles, filenames and code", async ({ page }) => {
  await start(page);
  await compose(page);
  const d = dialog(page),
    pub = d.locator(".feedback-preview");
  await d.getByLabel("Issue title").fill("@ @team a@b.com");
  await d
    .getByLabel("Body", { exact: true })
    .fill("[@crew](https://example.org/@crew) `@@` a@b.com @");
  await drop(page, "@_@.bin", 2);
  await row(page, "@_@.bin").getByRole("switch").uncheck();
  await expect.soft(pub.locator("article > h2")).toHaveText("＠ ＠team a@b.com");
  await expect
    .soft(pub.getByRole("link", { name: "＠crew" }))
    .toHaveAttribute("href", "https://example.org/＠crew");
  await expect.soft(pub.locator("code")).toHaveText("＠＠");
  await expect.soft(pub).toContainText("a@b.com ＠");
  await expect(pub).toContainText("＠_＠.bin");
});

test("files dropped or pasted while another file is processing are all kept in order", async ({
  page,
}) => {
  await start(page);
  await compose(page);
  const d = dialog(page),
    body = d.getByLabel("Body", { exact: true });
  await body.evaluate(async (input) => {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    canvas.getContext("2d")!.fillRect(0, 0, 64, 64);
    const png = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!)));
    const send = (type: "drop" | "paste", files: File[]) => {
      const transfer = new DataTransfer();
      for (const file of files) transfer.items.add(file);
      input.dispatchEvent(
        type === "paste"
          ? new ClipboardEvent("paste", {
              bubbles: true,
              cancelable: true,
              clipboardData: transfer,
            })
          : new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }),
      );
    };
    send("drop", [new File([new Uint8Array(4)], "first.bin")]);
    send("drop", [new File([new Uint8Array(4)], "second.bin")]);
    send("paste", [new File([png], "a.png", { type: "image/png" })]);
    send("paste", [new File([png], "b.png", { type: "image/png" })]);
  });
  await expect(row(page, "first.bin")).toBeVisible();
  await expect(row(page, "second.bin")).toBeVisible();
  await expect(body).toHaveValue(
    /!\[Screenshot 1\]\(attachment:2\)!\[Screenshot 2\]\(attachment:3\)$/,
  );
  await expect(d.getByRole("alert")).toHaveCount(0);
});

test("zero encrypted items omit the private line in preview and confirmation", async ({ page }) => {
  await start(page);
  await compose(page);
  await expect.soft(dialog(page).locator(".feedback-private-count")).toHaveCount(0);
  await postButton(page).click();
  await expect(confirm(page).getByText(/Encrypted for maintainers/)).toHaveCount(0);
});

test("posted attachment rows retain visibility without editing controls", async ({ page }) => {
  await start(page);
  await compose(page);
  await drop(page, "notes.bin", 3);
  await expect(row(page, "notes.bin")).toBeVisible();
  await drop(page, "public.bin", 2);
  await row(page, "public.bin").getByRole("switch").uncheck();
  await expect(row(page, "public.bin")).toContainText("anyone can download");
  await postButton(page).click();
  await confirm(page).getByRole("button", { name: "Post", exact: true }).click();
  await expect(dialog(page).getByText("Posted as issue #482")).toBeVisible();
  for (const name of ["notes.bin", "public.bin"]) {
    const file = row(page, name);
    await expect(file.getByRole("button")).toHaveCount(0);
    await expect(file.getByRole("switch")).toHaveCount(0);
  }
  await expect(row(page, "notes.bin")).toContainText("Encrypted");
  await expect(row(page, "public.bin")).toContainText("anyone can download");
});

test("toolbar uses stroke icons and exposes its supported keyboard shortcuts", async ({ page }) => {
  await start(page);
  await compose(page);
  const bar = dialog(page).getByRole("toolbar");
  await expect
    .soft(bar.locator('button svg[stroke="currentColor"][aria-hidden="true"]'))
    .toHaveCount(9);
  for (const [label, key] of [
    ["Bold", "B"],
    ["Italic", "I"],
    ["Link", "K"],
  ]) {
    const button = bar.getByRole("button", { name: new RegExp(label) });
    await expect.soft(button).toHaveAccessibleName(label + " (Ctrl+" + key + ")");
    await expect.soft(button).toHaveAttribute("title", label + " (Ctrl+" + key + ")");
  }
});

test("main window cancels file drops outside the composer and preserves text drag defaults", async ({
  page,
}) => {
  await start(page);
  const canceled = await page.evaluate(() => {
    const target = document.querySelector("main")!;
    return [true, false].flatMap((file) =>
      ["dragover", "drop"].map((type) => {
        const data = new DataTransfer();
        if (file) data.items.add(new File(["x"], "fixture.txt"));
        else data.setData("text/plain", "fixture");
        const event = new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data });
        target.dispatchEvent(event);
        return event.defaultPrevented;
      }),
    );
  });
  expect(canceled).toEqual([true, true, false, false]);
});

const runtimeLabels = [
  "App and engine versions",
  "Distribution",
  "This PC",
  "Recognition profile",
  "Reader selection",
  "Reader requested",
  "Reader used",
  "Reader fallbacks",
  "Languages",
  "Translation hardware",
  "Translation model",
  "Errors by support code",
  "Typical delay, last five subtitles",
  "Session length",
];

test("the runtime record is shown in plain words, sent by default and left out when cleared", async ({
  page,
}, info) => {
  await start(page, [], {}, { preview: previewWithRuntime });
  await compose(page);
  const d = dialog(page);
  await d.getByText("Suggested diagnostics").click();
  const record = d.getByLabel("Runtime diagnostics");
  await expect(record).toBeChecked();
  await expect(d.locator(".feedback-runtime dt")).toHaveText(runtimeLabels);
  const shown = d.locator(".feedback-runtime");
  for (const words of [
    "0.16.0 · 0.3.2",
    "Direct download",
    "ARM64, Windows build 26300",
    "Automatic, app default",
    "Automatic chose the reader",
    "Downloaded reader (korean)",
    "Windows OCR (ko)",
    "the reader download is missing",
    "ko to en, language list version 3",
    "NPU: an accelerator was available",
    "fictional-model-1.8b",
    "TRANSLATION_TIMEOUT × 2",
    "Reading 42 ms, translation 310 ms, in total 780 ms",
    "95 s",
  ])
    await expect(shown).toContainText(words);
  await expect(d.getByText("Encrypted for maintainers only: 1")).toBeVisible();
  if (process.env.MEOWCAL_SHOT_DIR)
    await page.screenshot({
      path: `${process.env.MEOWCAL_SHOT_DIR}/feedback-runtime-en.png`,
      animations: "disabled",
    });
  await postButton(page).click();
  await confirm(page).getByRole("button", { name: "Post", exact: true }).click();
  await expect(d.getByText("Posted as issue #482")).toBeVisible();
  expect(await page.evaluate(() => window.feedbackRequests[0].header)).toMatchObject({
    materialIds: ["runtime"],
  });

  await d.getByRole("button", { name: "Close", exact: true }).click();
  await compose(page);
  await d.getByText("Suggested diagnostics").click();
  await d.getByLabel("Runtime diagnostics").uncheck();
  await expect(d.getByText(/Encrypted for maintainers only/)).toHaveCount(0);
  await postButton(page).click();
  await confirm(page).getByRole("button", { name: "Post", exact: true }).click();
  await expect(d.getByText("Posted as issue #482")).toBeVisible();
  const [, removed] = await page.evaluate(() => window.feedbackRequests.map((r) => r.header));
  expect(removed).toMatchObject({ materialIds: [] });
  info.annotations.push({ type: "runtime", description: "record cleared before sending" });
});

test.describe("Chinese interface", () => {
  test.use({ locale: "zh-CN" });
  test("the runtime record is listed in Chinese", async ({ page }) => {
    await start(page, [], {}, { preview: previewWithRuntime, uiLanguage: "zh-CN" });
    await page.getByRole("button", { name: "反馈", exact: true }).click();
    const d = page.getByRole("dialog", { name: "反馈", exact: true });
    await d.getByText("建议附上的诊断资料").click();
    await expect(d.getByLabel("运行环境诊断")).toBeChecked();
    const shown = d.locator(".feedback-runtime");
    for (const words of [
      "ARM64，Windows 版本号 26300",
      "自动（应用默认）",
      "由自动方案选择识别器",
      "已下载的识别器（korean）",
      "NPU：有可用的加速器",
      "识别 42 毫秒，翻译 310 毫秒，合计 780 毫秒",
      "TRANSLATION_TIMEOUT × 2",
    ])
      await expect(shown).toContainText(words);
    await expect(d.locator(".feedback-runtime")).not.toContainText(
      /Reader|Direct download|chosen by you/,
    );
    if (process.env.MEOWCAL_SHOT_DIR)
      await page.screenshot({
        path: `${process.env.MEOWCAL_SHOT_DIR}/feedback-runtime-zh-CN.png`,
        animations: "disabled",
      });
  });
});

for (const [mode, viewport] of [
  ["light", { width: 1000, height: 700 }],
  ["dark", { width: 560, height: 430 }],
] as const) {
  test.describe(`Sketch feedback ${mode}`, () => {
    test.use({ viewport, deviceScaleFactor: mode === "dark" ? 1.5 : 1 });
    test("composer confirmation error receipt and history keep the drawing family", async ({
      page,
    }, info) => {
      await page.clock.install();
      await start(page, offline(allTries), { records: historyFixtures });
      await page.evaluate((mode) => {
        document.documentElement.dataset.family = "sketch";
        document.documentElement.dataset.theme = `sketch-${mode}`;
      }, mode);
      await compose(page);
      const nested = dialog(page);
      await expect(nested).toHaveCSS("border-radius", "20px");
      await expect(nested.locator(".glyph-sketch").first()).toHaveCSS("display", "inline");
      await expect(nested.locator(".glyph-classic").first()).toHaveCSS("display", "none");
      await nested.screenshot({ path: info.outputPath("composer.png"), animations: "disabled" });
      await postButton(page).click();
      const sheet = confirm(page);
      await expect(sheet).toBeVisible();
      await expect(sheet).toHaveCSS("border-radius", "20px");
      await sheet.screenshot({ path: info.outputPath("confirm.png"), animations: "disabled" });
      // All submissions above and below are handled by the in-memory Tauri bridge in start().
      await sheet.getByRole("button", { name: "Post", exact: true }).click();
      await exhaustRetries(page);
      await expect(sheet.getByRole("alert")).toBeVisible();
      await sheet.screenshot({ path: info.outputPath("error.png"), animations: "disabled" });
      await sheet.getByRole("button", { name: "Back" }).click();
      await postButton(page).click();
      await sheet.getByRole("button", { name: "Post", exact: true }).click();
      const receipt = nested.locator(".feedback-receipt");
      await expect(receipt).toBeVisible();
      await expect(receipt.locator(".glyph-sketch path").first()).toHaveCSS(
        "animation-name",
        "none",
      );
      await nested.screenshot({ path: info.outputPath("receipt.png"), animations: "disabled" });
      await nested.getByRole("button", { name: "Close", exact: true }).click();
      await page.getByRole("button", { name: "Feedback", exact: true }).click();
      await historyButton(page).click();
      await expect(historyPanel(page).getByText("#482")).toBeVisible();
      await page.screenshot({ path: info.outputPath("history.png"), animations: "disabled" });
      await page.keyboard.press("Escape");
      await page.emulateMedia({ forcedColors: "active" });
      await expect(nested.locator(".feedback-title")).toHaveCSS("border-top-style", "solid");
      await nested.screenshot({
        path: info.outputPath("forced-colors.png"),
        animations: "disabled",
      });
    });
  });
}
