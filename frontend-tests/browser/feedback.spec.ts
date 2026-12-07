import { expect, test, type Page } from "@playwright/test";
import type { FeedbackPreview } from "../../src/ui/feedback-model";

const preview: FeedbackPreview = {
  snapshotId: "local-snapshot",
  version: "0.10.0",
  stages: [{ stage: "translation", status: "failed", elapsedMs: 1200, code: "TRANSLATION_FAILED" }],
  materials: [
    {
      id: "words",
      kind: "translation",
      label: "Source and translation",
      text: "Fixture line\n示例译文",
    },
    { id: "folder", kind: "path", label: "Session log path", text: "C:\\fixture\\session.log" },
  ],
};

async function start(page: Page, data = preview) {
  await page.route("**/api/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    const response =
      path === "/api/engine/status"
        ? { phase: "ready" }
        : path === "/api/settings"
          ? { uiLanguage: "en" }
          : path === "/api/ocr/languages"
            ? ["en-US"]
            : null;
    return route.fulfill({ json: response });
  });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Let’s watch" })).toBeVisible();
  await page.evaluate((data) => {
    const original = window.TauriBridge.invoke;
    const requests: Array<Record<string, unknown>> = [];
    const previews: Array<Record<string, unknown>> = [];
    Object.assign(window, { feedbackRequests: requests, feedbackPreviews: previews });
    window.TauriBridge.invoke = async <T>(
      command: string,
      args?: Record<string, unknown>,
    ): Promise<T> => {
      if (command === "feedback_preview") {
        previews.push(structuredClone(args!));
        return data as T;
      }
      if (command === "feedback_send") {
        requests.push(structuredClone(args!.request as Record<string, unknown>));
        if (requests.length === 1) throw new Error("FEEDBACK_OFFLINE");
        return { issueNumber: 184 } as T;
      }
      return original<T>(command, args);
    };
  }, data);
}

test("feedback previews public text, keeps evidence private and retries one immutable request", async ({
  page,
}) => {
  await start(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const entry = page.getByRole("button", { name: "Feedback", exact: true });
  await entry.click();
  const dialog = page.getByRole("dialog", { name: "Feedback" });
  await expect(dialog.locator("footer p")).toHaveText(
    "Your title and description are public. Images and logs are encrypted for maintainers only.",
  );
  await dialog.getByLabel("Feedback type").selectOption("translation");
  await dialog.getByLabel("Issue title").fill("Incorrect wording");
  await dialog.getByLabel("Description").fill("A fixture translation reverses the meaning.");
  await dialog
    .getByRole("checkbox", { name: "Include app version and operating system", exact: true })
    .check();
  await expect(dialog.getByText("Fixture line", { exact: false })).toHaveCount(0);
  const materials = dialog.getByRole("switch", {
    name: "Attach encrypted troubleshooting materials",
  });
  await expect(materials).not.toBeChecked();
  await materials.check();
  await expect(dialog.locator("pre").first()).toHaveText("Fixture line\n示例译文");
  await dialog.getByRole("checkbox", { name: "Source and translation" }).check();
  await expect(dialog.getByRole("checkbox", { name: "Session log path" })).not.toBeChecked();
  await dialog.getByRole("button", { name: "Review issue" }).click();
  const publicPreview = dialog.getByRole("region", { name: "Public on GitHub" });
  await expect(dialog.getByText("Preview", { exact: true })).toBeVisible();
  await expect(publicPreview.getByRole("heading", { name: "Incorrect wording" })).toBeVisible();
  await expect(publicPreview.getByText("PeterShanxin / Meowcal-Sub")).toBeVisible();
  await expect(publicPreview.getByText("source:app", { exact: true })).toBeVisible();
  await expect(publicPreview).toContainText("A fixture translation reverses the meaning.");
  await expect(publicPreview).toContainText("0.10.0");
  await expect(publicPreview).not.toContainText("Fixture line");
  await expect(
    dialog.getByRole("region", { name: "Encrypted for maintainers only" }),
  ).toContainText("Source and translation");
  const send = dialog.getByRole("button", { name: "Create issue", exact: true });
  await send.click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await expect(dialog.getByRole("heading", { name: /Ticket #184/ })).toHaveCount(0);
  await send.click();
  await expect(dialog.getByRole("heading", { name: /Ticket #184/ })).toBeFocused();
  await expect(dialog.getByRole("link", { name: /View progress/ })).toHaveAttribute(
    "href",
    "https://github.com/PeterShanxin/Meowcal-Sub/issues/184",
  );
  const requests = await page.evaluate(
    () =>
      (window as unknown as { feedbackRequests: Array<Record<string, unknown>> }).feedbackRequests,
  );
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
  expect(requests[0]).toMatchObject({
    materialIds: ["words"],
    publicReport: { title: "Incorrect wording", basic: true },
    snapshotId: "local-snapshot",
    type: "translation",
  });
  await page.keyboard.press("Escape");
  await expect(dialog).not.toBeVisible();
  await expect(entry).toBeFocused();
});

test("a capture error opens a prepared draft and still needs public text", async ({ page }) => {
  await start(page);
  await page.evaluate(() =>
    window.TauriBridge.event.emit("capture-status", {
      isError: true,
      message: "Screen capture failed",
      faultCode: "CAPTURE_FAILED",
      feedbackToken: "17/5",
    }),
  );
  await page.getByRole("button", { name: "Report error" }).click();
  const dialog = page.getByRole("dialog");
  const previews = await page.evaluate(
    () =>
      (window as unknown as { feedbackPreviews: Array<Record<string, unknown>> }).feedbackPreviews,
  );
  expect(previews).toEqual([{ faultCode: "CAPTURE_FAILED", faultToken: "17/5" }]);
  await expect(dialog.getByLabel("Feedback type")).toHaveValue("error");
  await expect(dialog.getByLabel("Description")).toHaveAttribute("required", "");
  await dialog.getByLabel("Issue title").fill("Capture failure");
  await dialog.getByLabel("Description").fill("The screen capture stopped.");
  await dialog.getByRole("button", { name: "Review issue" }).click();
  await dialog.getByRole("button", { name: "Create issue" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByRole("button", { name: "Create issue" }).click();
  await expect(dialog.getByRole("heading", { name: /Ticket #184/ })).toBeVisible();
});

test("turning attachments off removes every selection from the sent draft", async ({ page }) => {
  await start(page);
  await page.getByRole("button", { name: "Feedback", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Feedback type").selectOption("ocr");
  await expect(
    dialog.getByText(/To include the captured region and recognized text/),
  ).toBeVisible();
  await dialog.getByLabel("Issue title").fill("Test issue");
  await dialog.getByLabel("Description").fill("Fixture");
  const toggle = dialog.getByRole("switch");
  const version = dialog.getByRole("checkbox", {
    name: "Include app version and operating system",
  });
  await version.check();
  await expect(toggle).not.toBeChecked();
  await toggle.check();
  await expect(dialog.getByText("Diagnostic details", { exact: true })).toBeVisible();
  await dialog.getByText("Diagnostic details", { exact: true }).click();
  await expect(dialog.getByText("TRANSLATION_FAILED")).toBeVisible();
  await dialog.getByRole("checkbox", { name: "Session log path" }).check();
  await toggle.uncheck();
  await expect(version).toBeChecked();
  await expect(dialog.getByText("Diagnostic details", { exact: true })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Review issue" }).click();
  await expect(dialog.getByText("No private attachments selected.")).toBeVisible();
  await dialog.getByRole("button", { name: "Create issue" }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  const requests = await page.evaluate(
    () =>
      (window as unknown as { feedbackRequests: Array<Record<string, unknown>> }).feedbackRequests,
  );
  expect(requests[0]).toMatchObject({ materialIds: [], publicReport: { basic: true } });
});

test("an invalid description from a closed draft does not block reporting an error", async ({
  page,
}) => {
  await start(page);
  await page.getByRole("button", { name: "Feedback", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Feedback type").selectOption("other");
  await dialog.getByLabel("Issue title").fill("A test");
  await dialog.getByLabel("Description").fill("   ");
  await dialog.getByRole("button", { name: "Review issue" }).click();
  await expect(dialog.getByLabel("Description")).toBeFocused();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await page.evaluate(() =>
    window.TauriBridge.event.emit("capture-status", {
      isError: true,
      message: "Screen capture failed",
    }),
  );
  await page.getByRole("button", { name: "Report error" }).click();
  await dialog.getByLabel("Issue title").fill("New title");
  await dialog.getByLabel("Description").fill("A new description.");
  await dialog.getByRole("button", { name: "Review issue" }).click();
  await dialog.getByRole("button", { name: "Create issue" }).click();
  await expect(dialog.getByRole("alert")).toContainText("The service did not confirm delivery");
});

test("feedback actions fit at a narrow window width", async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 540 });
  await start(page);
  await page.getByRole("button", { name: "Feedback", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Feedback" });
  await dialog.getByLabel("Feedback type").selectOption("other");
  await dialog.getByLabel("Issue title").fill("A narrow-window report");
  await dialog.getByLabel("Description").fill("A fixture report.");
  const review = dialog.getByRole("button", { name: "Review issue", exact: true });
  await expect(review).toBeVisible();
  const padding = await review.evaluate((button) => {
    const label = document.createRange();
    label.selectNodeContents(button);
    const text = label.getBoundingClientRect();
    const bounds = button.getBoundingClientRect();
    return Math.min(text.left - bounds.left, bounds.right - text.right);
  });
  expect(padding).toBeGreaterThanOrEqual(8);
  await review.click();
  await expect(dialog.getByRole("button", { name: "Create issue", exact: true })).toBeVisible();
});

test("pick, remove, and paste a private image without publishing a filename", async ({ page }) => {
  await start(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Feedback", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Feedback" });
  await dialog.getByLabel("Feedback type").selectOption("ocr");
  await dialog.getByLabel("Issue title").fill("Wrong text in capture");
  await dialog.getByLabel("Description").fill("The highlighted line is not recognized.");
  const png = await page.evaluate(() => {
    const canvas = document.createElement("canvas");
    return canvas.toDataURL("image/png").split(",")[1];
  });
  await dialog.getByLabel("Attach an image").setInputFiles({
    name: "private-name.png",
    mimeType: "image/png",
    buffer: Buffer.from(png, "base64"),
  });
  await expect(dialog.getByRole("img", { name: "Attached image" })).toBeVisible();
  await dialog.getByRole("button", { name: "Remove image" }).click();
  await expect(dialog.getByRole("img", { name: "Attached image" })).toHaveCount(0);

  await dialog.getByLabel("Description").evaluate((input, base64) => {
    const clipboard = new DataTransfer();
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    clipboard.items.add(new File([bytes], "clipboard-private.png", { type: "image/png" }));
    input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true }));
  }, png);
  await expect(dialog.getByRole("img", { name: "Attached image" })).toBeVisible();
  await dialog.getByRole("button", { name: "Review issue" }).click();
  const publicPreview = dialog.getByRole("region", { name: "Public on GitHub" });
  await expect(publicPreview.getByRole("img")).toHaveCount(0);
  await expect(publicPreview).not.toContainText("Attached image");
  await expect(publicPreview).toContainText("Encrypted diagnostics (maintainers only)");
  await expect(
    dialog.getByRole("region", { name: "Encrypted for maintainers only" }),
  ).toContainText("Attached image");

  await dialog.getByRole("button", { name: "Create issue", exact: true }).click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await dialog.getByRole("button", { name: "Create issue", exact: true }).click();
  await expect(dialog.getByRole("heading", { name: /Ticket #184/ })).toBeVisible();
  const requests = await page.evaluate(
    () =>
      (
        window as unknown as {
          feedbackRequests: Array<Record<string, unknown>>;
        }
      ).feedbackRequests,
  );
  expect(requests).toHaveLength(2);
  expect(requests[0]).toEqual(requests[1]);
  expect(requests[0].imagePng).toMatch(/^iVBORw0KGgo/);
  expect(JSON.stringify(requests)).not.toContain("clipboard-private.png");
  await page.evaluate(() =>
    Object.defineProperty(navigator.clipboard, "writeText", {
      configurable: true,
      value: async (value: string) => Object.assign(window, { copiedFeedbackLink: value }),
    }),
  );
  await dialog.getByRole("button", { name: "Copy link" }).click();
  await expect(dialog.getByText("Link copied")).toBeVisible();
  expect(await page.evaluate(() => Reflect.get(window, "copiedFeedbackLink"))).toBe(
    "https://github.com/PeterShanxin/Meowcal-Sub/issues/184",
  );
});

test("pasting into the public description previews the image, but private uploads stay separate", async ({
  page,
}) => {
  await start(page, { ...preview, mayPublishImage: true });
  await page.getByRole("button", { name: "Feedback", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Feedback" });
  await dialog.getByLabel("Feedback type").selectOption("ocr");
  await dialog.getByLabel("Issue title").fill("Test screenshot visibility");
  const description = dialog.getByRole("textbox", { name: "Public description" });
  await description.fill("Synthetic description.");
  const png = await page.evaluate(() => document.createElement("canvas").toDataURL().split(",")[1]);
  await description.evaluate((input, base64) => {
    const clipboard = new DataTransfer();
    const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
    clipboard.items.add(new File([bytes], "public.png", { type: "image/png" }));
    input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: clipboard, bubbles: true }));
  }, png);
  await expect(dialog.getByRole("img", { name: "Public image preview" })).toBeVisible();
  const privateMaterials = dialog.getByText("Attach private materials", { exact: true });
  await expect(dialog.getByLabel("Attach an image")).toBeHidden();
  await privateMaterials.click();
  await dialog.getByLabel("Attach an image").setInputFiles({
    name: "private.png",
    mimeType: "image/png",
    buffer: Buffer.from(png, "base64"),
  });
  await expect(dialog.getByRole("img", { name: "Attached image" })).toBeVisible();
  await privateMaterials.click();
  await dialog.getByRole("button", { name: "Review issue" }).click();
  const publicPanel = dialog.getByRole("region", { name: "Public on GitHub" });
  const privatePanel = dialog.getByRole("region", { name: "Encrypted for maintainers only" });
  await expect(publicPanel.getByRole("img", { name: "Public image preview" })).toBeVisible();
  await expect(publicPanel).not.toContainText("Attached image");
  await expect(privatePanel).toContainText("Attached image");
  await expect(dialog.getByRole("button", { name: "Create issue" })).toBeDisabled();
  await dialog.getByRole("button", { name: "Back", exact: true }).click();
  await dialog.getByRole("button", { name: "Remove image", exact: true }).click();
  await dialog.getByRole("button", { name: "Review issue" }).click();
  await expect(publicPanel.getByRole("img")).toHaveCount(0);
  await expect(privatePanel).toContainText("Attached image");
  await expect(dialog.getByRole("button", { name: "Create issue" })).toBeEnabled();
});
