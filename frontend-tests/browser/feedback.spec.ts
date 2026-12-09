import { crc32 } from "node:zlib";
import { expect, test, type Page } from "@playwright/test";
import type { FeedbackPreview, FeedbackType } from "../../src/ui/feedback-model";

test.describe.configure({ mode: "parallel" });

const preview: FeedbackPreview = {
  snapshotId: "fixture-snapshot",
  receiverOrigin: "https://reports.example.test",
  version: "0.14.0",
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
  }
}

async function start(
  page: Page,
  failOnce: boolean | string = false,
  history: {
    records?: HistoryFixture[];
    unavailable?: boolean;
    persistDraft?: boolean;
    retryFailure?: string;
  } = {},
) {
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    return route.fulfill({
      json:
        path === "/api/engine/status"
          ? { phase: "ready" }
          : path === "/api/settings"
            ? { uiLanguage: "en" }
            : path === "/api/ocr/languages"
              ? ["en-US"]
              : null,
    });
  });
  await page.goto("/");
  await expect(page.locator("#home-title")).toBeVisible();
  await page.evaluate(
    ({ preview, failOnce, history }) => {
      const original = window.TauriBridge.invoke;
      let records = history.records ?? [];
      const draftKey = "fixture-feedback-draft";
      const attemptKey = "fixture-feedback-attempt";
      let draftBytes = new ArrayBuffer(0);
      let attempt = JSON.parse(sessionStorage.getItem(attemptKey) ?? "null");
      if (history.persistDraft) {
        draftBytes = Uint8Array.from(JSON.parse(sessionStorage.getItem(draftKey) ?? "[]")).buffer;
      }
      window.feedbackRequests = [];
      window.feedbackPreviews = [];
      window.feedbackOpened = [];
      window.feedbackCopied = [];
      window.feedbackRemoved = [];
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
        if (command === "feedback_draft_load") return draftBytes as T;
        if (command === "feedback_draft_save") {
          draftBytes = (args as ArrayBuffer).slice(0);
          if (history.persistDraft)
            sessionStorage.setItem(draftKey, JSON.stringify([...new Uint8Array(draftBytes)]));
          return undefined as T;
        }
        if (command === "feedback_pending_status") return attempt as T;
        if (command === "feedback_pending_retry") {
          const { id } = args as { id: string };
          if (id !== attempt?.id) throw Error("Wrong original request ID");
          const record = attempt.record;
          attempt = null;
          sessionStorage.removeItem(attemptKey);
          if (history.retryFailure) throw Error(history.retryFailure);
          records.push(record);
          return { issueNumber: 482, savedToHistory: true } as T;
        }
        if (command === "feedback_send") {
          const buffer = args as ArrayBuffer,
            len = new DataView(buffer).getUint32(0);
          const header = JSON.parse(new TextDecoder().decode(buffer.slice(4, 4 + len)));
          window.feedbackRequests.push({ header, data: [...new Uint8Array(buffer, 4 + len)] });
          if (failOnce && window.feedbackRequests.length === 1) {
            if (history.persistDraft) {
              attempt = {
                id: header.requestId,
                title: header.publicReport.title,
                record: {
                  issueNumber: 482,
                  title: header.publicReport.title,
                  type: header.type,
                  postedAt: Date.now(),
                },
              };
              sessionStorage.setItem(attemptKey, JSON.stringify(attempt));
            }
            throw Error(typeof failOnce === "string" ? failOnce : "FEEDBACK_OFFLINE");
          }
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
    { preview, failOnce, history },
  );
}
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
const row = (page: Page, name: string) =>
  dialog(page).locator(".feedback-file").filter({ hasText: name });
const postButton = (page: Page) => dialog(page).getByRole("button", { name: "Post to GitHub" });
const historyButton = (page: Page) => dialog(page).getByRole("button", { name: "My feedback" });
const historyPanel = (page: Page) => dialog(page).getByRole("region", { name: "My feedback" });

test("successful feedback appears in history after reopening the dialog", async ({ page }) => {
  await start(page, true);
  await compose(page);
  await postButton(page).click();
  await confirm(page).getByRole("button", { name: "Post", exact: true }).click();
  await expect(confirm(page).getByText("Still trying to confirm your feedback…")).toBeVisible();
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

test("a history storage error leaves the posted issue receipt available", async ({ page }) => {
  await start(page, false, { unavailable: true });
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
  await start(page, false, { records: historyFixtures.slice(0, 1) });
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
    await start(page, false, { records: historyFixtures });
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
    await start(page, true);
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
    await d.getByLabel("Include app version and Windows").check();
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
    await expect(c).toContainText("Inline images: 1. Public files: 1.");
    await expect(c).toContainText("Encrypted for maintainers only: 2");
    await shot("confirm");
    const heights = await c
      .locator("footer button")
      .evaluateAll((buttons) => buttons.map((b) => b.getBoundingClientRect().height));
    expect(heights).toEqual([heights[1], heights[1]]);
    await c.getByRole("button", { name: "Cancel" }).click();
    await postButton(page).click();
    await c.getByRole("button", { name: "Post", exact: true }).click();
    await expect(c.getByText("Still trying to confirm your feedback…")).toBeVisible();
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
    expect(result.requests).toHaveLength(2);
    expect(result.requests[0]).toEqual(result.requests[1]);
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

test("opening a capture error preserves the draft until the user discards it", async ({ page }) => {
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
  await expect(d.getByLabel("Issue title")).toHaveValue("Moonrise at the observatory");
  await expect(d.getByLabel("Feedback type")).toHaveValue("error");
  await d.getByRole("button", { name: "Discard draft" }).click();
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
  await page.emulateMedia({ reducedMotion: "reduce" });
  await start(page, "FEEDBACK_BODY_TOO_LONG");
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
  await expect(confirm(page).getByRole("alert")).toBeVisible();
  await confirm(page).getByRole("button", { name: "Cancel" }).click();
  await expect(confirm(page)).toHaveCount(0);
  await body.fill("A clearer description.");
  await postButton(page).click();
  await confirm(page).getByRole("button", { name: "Post", exact: true }).click();
  await expect(d.getByText("Posted as issue #482")).toBeVisible();
  const ids = await page.evaluate(() => window.feedbackRequests.map((r) => r.header.requestId));
  expect(ids[0]).not.toEqual(ids[1]);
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

test("reopening public image drafts preserves original bytes when encrypted again", async ({
  page,
}) => {
  await start(page, false, { persistDraft: true });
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
    await row(page, name).getByRole("switch").uncheck();
    await expect(row(page, name)).toContainText("anyone can download");
  }
  await d.getByRole("button", { name: "Close", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem("fixture-feedback-draft")))
    .not.toBeNull();
  await start(page, false, { persistDraft: true });
  await page.getByRole("button", { name: "Feedback", exact: true }).click();
  await expect(row(page, "public.png")).toContainText("anyone can download");
  await expect(row(page, "private.png")).toContainText("anyone can download");
  await row(page, "private.png").getByRole("switch").check();
  await expect(row(page, "private.png").getByRole("switch")).toBeChecked();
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

test("receiver limit counts the complete expanded issue in Unicode code points", async ({
  page,
}) => {
  await start(page);
  await compose(page);
  const d = dialog(page),
    body = d.getByLabel("Body", { exact: true });
  const name = "星".repeat(24) + "_(a).bin";
  await drop(page, name, 3);
  await row(page, name).getByRole("switch").uncheck();
  await expect(row(page, name)).toContainText("Public (anyone can download)");
  await drop(page, "private.txt", 2);
  await expect(row(page, "private.txt").getByRole("switch")).toBeChecked();
  await d.getByLabel("Include app version and Windows").check();
  const worstUrl =
    preview.receiverOrigin +
    "/v1/files/" +
    "a".repeat(32) +
    "/" +
    "%FF".repeat(Buffer.byteLength(name));
  const sourceLink = "![図](attachment:0)";
  const issueLink = "![図](" + worstUrl + ")";
  const suffix = [
    "- [" + "星".repeat(24) + "\\_\\(a\\)\\.bin](" + worstUrl + ") (3 bytes)",
    "App version: `0.14.0` · OS: Windows",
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
  await d.getByLabel("Include app version and Windows").uncheck();
  await postButton(page).click();
  await expect(confirm(page)).toBeVisible();
});

for (const [code, message] of [
  ["FEEDBACK_DRAFT_CHANGED", "This draft changed. Choose Post to send it again."],
  [
    "FEEDBACK_DRAFT_EXPIRED",
    "The uploaded files for this draft expired. Choose Post to send it again.",
  ],
]) {
  test(`receiver ${code} uses a fresh request ID on the next Post`, async ({ page }) => {
    await start(page, code);
    await compose(page);
    await postButton(page).click();
    const c = confirm(page),
      post = c.getByRole("button", { name: "Post", exact: true });
    await post.click();
    await expect.soft(c.getByRole("alert")).toHaveText(message);
    await post.click();
    await expect(dialog(page).getByText("Posted as issue #482")).toBeVisible();
    const [first, second] = await page.evaluate(() => window.feedbackRequests.map((r) => r.header));
    expect(second.requestId).not.toEqual(first.requestId);
    expect({ ...second, requestId: first.requestId }).toEqual(first);
  });
}

test("receiver body rejection explains how to shorten the draft", async ({ page }) => {
  await start(page, "FEEDBACK_BODY_TOO_LONG");
  await compose(page);
  await postButton(page).click();
  await confirm(page).getByRole("button", { name: "Post", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText(longBodyMessage);
});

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

test("reopening restores an unsent draft and file visibility without posting", async ({ page }) => {
  await start(page, false, { persistDraft: true });
  await compose(page);
  await drop(page, "private-example.txt", 12);
  await expect(row(page, "private-example.txt").getByRole("switch")).toBeChecked();
  await dialog(page).getByRole("button", { name: "Close", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => sessionStorage.getItem("fixture-feedback-draft")))
    .not.toBeNull();
  await start(page, false, { persistDraft: true });
  await page.getByRole("button", { name: "Feedback", exact: true }).click();
  await expect(dialog(page).getByLabel("Issue title")).toHaveValue("Moonrise at the observatory");
  await expect(row(page, "private-example.txt").getByRole("switch")).toBeChecked();
  expect(await page.evaluate(() => window.feedbackRequests)).toHaveLength(0);
  await dialog(page).getByRole("button", { name: "Discard draft" }).click();
  await expect(dialog(page).getByLabel("Issue title")).toHaveValue("");
  await expect(row(page, "private-example.txt")).toHaveCount(0);
});

for (const edited of [false, true]) {
  test(`restarts after a lost receipt and finds the original ticket${edited ? " without sending edits" : ""}`, async ({
    page,
  }) => {
    await start(page, "FEEDBACK_PENDING:120", { persistDraft: true });
    await compose(page);
    await postButton(page).click();
    await confirm(page).getByRole("button", { name: "Post", exact: true }).click();
    await expect(
      confirm(page).getByRole("button", { name: "Try again", exact: true }),
    ).toBeVisible();
    await start(page, false, { persistDraft: true });
    await page.getByRole("button", { name: "Feedback", exact: true }).click();
    const d = dialog(page);
    await expect(d.getByLabel("Issue title")).toHaveValue("Moonrise at the observatory");
    await expect(d.getByText("A previous submission hasn’t been confirmed.")).toBeVisible();
    expect(await page.evaluate(() => window.feedbackRequests)).toHaveLength(0);
    if (edited) {
      await d.getByLabel("Issue title").fill("Revised report");
      await postButton(page).click();
      await expect(d.getByRole("alert")).toContainText("previous submission");
    }
    await d.getByRole("button", { name: "Retry previous submission" }).click();
    expect(await page.evaluate(() => window.feedbackRequests)).toHaveLength(0);
    if (edited) {
      await expect(d.getByLabel("Issue title")).toHaveValue("Revised report");
      await expect(
        d.getByRole("link", { name: "Previous feedback confirmed: #482" }),
      ).toBeVisible();
      await postButton(page).click();
      await expect(confirm(page)).toBeVisible();
      expect(await page.evaluate(() => window.feedbackRequests)).toHaveLength(0);
      await confirm(page).getByRole("button", { name: "Cancel" }).click();
    } else {
      await expect(d.getByText("Posted as issue #482")).toBeVisible();
    }
    await historyButton(page).click();
    await expect(historyPanel(page).getByRole("listitem")).toHaveCount(1);
  });
}

test("retrying an expired previous submission persists a new request ID before posting again", async ({
  page,
}) => {
  await start(page, "FEEDBACK_PENDING:120", { persistDraft: true });
  await compose(page);
  await postButton(page).click();
  await confirm(page).getByRole("button", { name: "Post", exact: true }).click();
  await expect(confirm(page).getByRole("button", { name: "Try again" })).toBeVisible();
  const [original] = await page.evaluate(() => window.feedbackRequests);
  await start(page, false, { persistDraft: true, retryFailure: "FEEDBACK_DRAFT_EXPIRED" });
  await page.getByRole("button", { name: "Feedback", exact: true }).click();
  await dialog(page).getByRole("button", { name: "Retry previous submission" }).click();
  await expect(dialog(page).getByRole("alert")).toContainText(
    "uploaded files for this draft expired",
  );
  expect(await page.evaluate(() => window.feedbackRequests)).toHaveLength(0);
  await start(page, false, { persistDraft: true });
  await page.getByRole("button", { name: "Feedback", exact: true }).click();
  await postButton(page).click();
  await confirm(page).getByRole("button", { name: "Post", exact: true }).click();
  await expect(dialog(page).getByText("Posted as issue #482")).toBeVisible();
  const [retried] = await page.evaluate(() => window.feedbackRequests);
  expect(retried.header.requestId).not.toBe(original.header.requestId);
  expect({ ...retried.header, requestId: original.header.requestId }).toEqual(original.header);
});
