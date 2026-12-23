import { expect, test, type Page } from "@playwright/test";
import {
  compose,
  confirm,
  dialog,
  drop,
  image,
  openFeedback,
  postButton,
  preview,
  previewWithRuntime,
  row,
  savedDraft,
  sentCount,
  start,
  unconfirmedMessage,
} from "./feedback-fixture";

test.describe.configure({ mode: "parallel" });

const title = (page: Page) => dialog(page).getByLabel("Issue title");
const notice = (page: Page) => dialog(page).locator(".feedback-draft-notice");
const discard = (page: Page) => dialog(page).getByRole("button", { name: "Discard draft" });
const receipt = (page: Page) => dialog(page).locator(".feedback-receipt");
const requests = (page: Page) => page.evaluate(() => window.feedbackRequests);
const restoredMessage = "Restored your unposted draft.";
const unconfirmedDraft = "Could not confirm whether this feedback was posted.";
const earlierUnconfirmed = "Could not confirm whether an earlier version was posted.";

const earlierSheet = (page: Page) =>
  page.getByRole("dialog", { name: "Try the earlier version again?" });

async function close(page: Page) {
  await dialog(page).getByRole("button", { name: "Close", exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
}
async function post(page: Page) {
  await postButton(page).click();
  await confirm(page).getByRole("button", { name: "Post", exact: true }).click();
}
/** Post, lose the answer, and stop waiting for it. */
async function loseAnswer(page: Page) {
  await post(page);
  await expect.poll(() => sentCount(page)).toBe(1);
  await confirm(page).getByRole("button", { name: "Stop", exact: true }).click();
  await expect(confirm(page).getByRole("alert")).toHaveText(unconfirmedMessage);
  await confirm(page).getByRole("button", { name: "Back" }).click();
}

test("a draft with its files comes back after closing the form and after a restart", async ({
  page,
}) => {
  await start(page);
  await compose(page);
  await image(page);
  await drop(page, "notes.bin", 3);
  await drop(page, "public.bin", 2);
  await row(page, "public.bin").getByRole("switch").uncheck();
  await expect(row(page, "public.bin")).toContainText("Public");
  await expect(notice(page)).toHaveText("");
  await close(page);
  for (const restart of [false, true]) {
    if (restart) await start(page);
    await openFeedback(page);
    await expect(notice(page)).toHaveText(restoredMessage);
    await expect(dialog(page).getByLabel("Feedback type")).toHaveValue("translation");
    await expect(title(page)).toHaveValue("Moonrise at the observatory");
    await expect(dialog(page).getByLabel("Body", { exact: true })).toHaveValue(
      /^The last line of the moonrise scene appears twice\.\n\n!\[Screenshot 1\]\(attachment:0\)$/,
    );
    await expect(dialog(page).locator(".feedback-preview img")).toBeVisible();
    await expect(row(page, "notes.bin").getByRole("switch")).toBeChecked();
    await expect(row(page, "public.bin").getByRole("switch")).not.toBeChecked();
    expect(await sentCount(page)).toBe(0);
    if (!restart) await close(page);
  }
  await post(page);
  await expect(receipt(page)).toContainText("Posted as issue #482");
  const [{ header }] = await requests(page);
  expect(await sentCount(page)).toBe(1);
  expect(header).toMatchObject({
    description: expect.stringMatching(/\(attachment:0\)$/),
    files: [{ name: "screenshot-1.png" }, { name: "public.bin", size: 2 }],
    privateFiles: [{ name: "notes.bin", size: 3 }],
  });
  await expect.poll(() => savedDraft(page)).toBeNull();
  await close(page);
  await openFeedback(page);
  await expect(title(page)).toHaveValue("");
  await expect(notice(page)).toHaveText("");
});

test("Discard draft clears the form and the saved copy", async ({ page }) => {
  await start(page);
  await openFeedback(page);
  await expect(postButton(page)).toBeEnabled();
  await expect(discard(page)).toHaveCount(0);
  await close(page);
  await compose(page);
  await drop(page, "notes.bin", 3);
  await expect.poll(() => savedDraft(page)).toContain("notes.bin");
  await discard(page).click();
  await expect(title(page)).toHaveValue("");
  await expect(row(page, "notes.bin")).toHaveCount(0);
  await expect(dialog(page).getByLabel("Feedback type")).toBeFocused();
  await expect.poll(() => savedDraft(page)).toBeNull();
  await close(page);
  await openFeedback(page);
  await expect(postButton(page)).toBeEnabled();
  await expect(title(page)).toHaveValue("");
});

test("an emptied draft is not kept", async ({ page }) => {
  await start(page);
  await compose(page);
  await expect.poll(() => savedDraft(page)).not.toBeNull();
  await title(page).fill("");
  await dialog(page).getByLabel("Body", { exact: true }).fill("");
  await expect.poll(() => savedDraft(page)).toBeNull();
});

test("diagnostics never reach the saved draft", async ({ page }) => {
  await start(page);
  await compose(page);
  await dialog(page).getByText("Suggested diagnostics").click();
  for (const name of ["Source and translation", "Session log path"])
    await dialog(page).getByRole("checkbox", { name }).check();
  const clean = async () => {
    const saved = await savedDraft(page);
    expect(saved).not.toContain("天文台");
    expect(saved).not.toContain("session.log");
  };
  await expect.poll(() => savedDraft(page)).toContain('"diagnostics":true');
  await clean();
  await start(page, ["HOLD"]);
  await openFeedback(page);
  await expect(notice(page)).toContainText("Diagnostics are not saved with the draft.");
  await dialog(page).getByText("Suggested diagnostics").click();
  await expect(
    dialog(page).getByRole("checkbox", { name: "Source and translation" }),
  ).not.toBeChecked();
  // A report on its way is saved without them too.
  await dialog(page).getByRole("checkbox", { name: "Session log path" }).check();
  await post(page);
  await expect.poll(() => sentCount(page)).toBe(1);
  expect(await savedDraft(page)).toContain('"encrypted":1');
  await clean();
  // After a restart, selecting them again is still the same report.
  await start(page);
  await openFeedback(page);
  await expect(notice(page)).toContainText(unconfirmedDraft);
  await expect(notice(page)).not.toContainText("Diagnostics are not saved");
  await dialog(page).getByText("Suggested diagnostics").click();
  await dialog(page).getByRole("checkbox", { name: "Session log path" }).check();
  await postButton(page).click();
  await expect(confirm(page).getByRole("alert")).toHaveText(unconfirmedMessage);
});

test("a runtime record that was left out stays out", async ({ page }) => {
  await start(page, [], {}, { preview: previewWithRuntime });
  await compose(page);
  const record = dialog(page).getByRole("checkbox", { name: "Runtime diagnostics" });
  await dialog(page).getByText("Suggested diagnostics").click();
  await expect(record).toBeChecked();
  await record.uncheck();
  await close(page);
  await openFeedback(page);
  await expect(notice(page)).toHaveText(restoredMessage);
  await dialog(page).getByText("Suggested diagnostics").click();
  await expect(record).not.toBeChecked();
});

for (const quit of ["after the answer was lost", "during the upload"]) {
  test(`a report from a restart ${quit} keeps its identity`, async ({ page }) => {
    await start(page, ["HOLD"], {}, { preview: previewWithRuntime });
    await compose(page);
    await image(page);
    await drop(page, "notes.bin", 3);
    await expect(row(page, "notes.bin")).toBeVisible();
    if (quit === "during the upload") {
      await post(page);
      await expect.poll(() => sentCount(page)).toBe(1);
    } else await loseAnswer(page);
    const [first] = await requests(page);
    expect(first.header.materialIds).toEqual(["runtime"]);

    await start(page, [], {}, { preview: previewWithRuntime });
    await openFeedback(page);
    await expect(notice(page)).toContainText(unconfirmedDraft);
    await expect(notice(page)).not.toContainText(restoredMessage);
    expect(await sentCount(page)).toBe(0);
    await postButton(page).click();
    await expect(confirm(page).getByRole("alert")).toHaveText(unconfirmedMessage);
    await confirm(page).getByRole("button", { name: "Back" }).click();
    await notice(page).getByRole("button", { name: "Try again" }).click();
    await expect(dialog(page).getByText("Posted as issue #482")).toBeVisible();
    const [again] = await requests(page);
    const { snapshotId: _, ...sent } = first.header;
    expect(again.header).toEqual({
      ...sent,
      snapshotId: "",
      materialIds: [],
      resend: { version: "0.14.0", encrypted: 2 },
    });
    expect(again.data).toEqual(first.data);
    expect(await sentCount(page)).toBe(1);
    await expect.poll(() => savedDraft(page)).toBeNull();
  });
}

test("a revised draft stays apart from the earlier version that was not confirmed", async ({
  page,
}, info) => {
  await start(page, ["HOLD"]);
  await compose(page);
  await loseAnswer(page);
  const [first] = await requests(page);
  await start(page);
  await openFeedback(page);
  await expect(notice(page)).toContainText(unconfirmedDraft);
  await title(page).fill("A revised title");
  await expect(notice(page)).toContainText(earlierUnconfirmed);
  await page.screenshot({ path: info.outputPath("earlier.png"), animations: "disabled" });
  await notice(page).getByRole("button", { name: "Try again" }).click();
  await expect(earlierSheet(page)).toContainText(
    "If “Moonrise at the observatory” did not arrive, it is posted now with its earlier text.",
  );
  expect(await sentCount(page)).toBe(0);
  await earlierSheet(page).getByRole("button", { name: "Try again" }).click();
  await expect(notice(page)).toContainText("An earlier version was posted as issue #482.");
  await expect(notice(page)).toBeFocused();
  await expect(title(page)).toHaveValue("A revised title");
  await notice(page).getByRole("button", { name: "Open" }).click();
  await expect
    .poll(() => page.evaluate(() => window.feedbackOpened))
    .toEqual(["https://github.com/PeterShanxin/Meowcal-Sub/issues/482"]);
  await postButton(page).click();
  await expect(confirm(page).getByRole("alert")).toHaveCount(0);
  await confirm(page).getByRole("button", { name: "Post", exact: true }).click();
  await expect(receipt(page)).toBeVisible();
  const [again, revised] = await requests(page);
  expect(again.header.requestId).toBe(first.header.requestId);
  expect(revised.header.requestId).not.toBe(first.header.requestId);
  expect(revised.header).toMatchObject({ publicReport: { title: "A revised title" } });
});

test("an earlier version that was not posted leaves the revised draft", async ({ page }) => {
  await start(page, ["HOLD", "FEEDBACK_DRAFT_EXPIRED"]);
  await compose(page);
  await loseAnswer(page);
  await title(page).fill("A revised title");
  await notice(page).getByRole("button", { name: "Try again" }).click();
  const sheet = earlierSheet(page);
  await sheet.getByRole("button", { name: "Try again" }).click();
  await expect(sheet.getByRole("alert")).toHaveText("The earlier version was not posted.");
  await expect(sheet.getByRole("button")).toHaveText(["Back"]);
  await sheet.getByRole("button", { name: "Back" }).click();
  await expect(notice(page)).toHaveText("");
  await expect(notice(page)).toBeFocused();
  await expect(title(page)).toHaveValue("A revised title");
});

test("a saved file that is gone is named and the rest comes back", async ({ page }) => {
  await start(page);
  await compose(page);
  await image(page);
  await drop(page, "notes.bin", 3);
  await expect(row(page, "notes.bin")).toBeVisible();
  await close(page);
  await expect.poll(() => savedDraft(page)).toContain("notes.bin");
  await page.evaluate(() => {
    const saved = JSON.parse(sessionStorage.getItem("feedback-draft-general")!);
    for (const digest of Object.keys(saved.files)) saved.files[digest] = null;
    sessionStorage.setItem("feedback-draft-general", JSON.stringify(saved));
  });
  await openFeedback(page);
  await expect(notice(page)).toContainText(
    "Could not restore screenshot-1.png and notes.bin. Add them again.",
  );
  await expect(dialog(page).getByLabel("Body", { exact: true })).toHaveValue(
    "The last line of the moonrise scene appears twice.\n\n",
  );
  await post(page);
  await expect(dialog(page).getByText("Posted as issue #482")).toBeVisible();
});

test("a full disk is named and does not stop the post", async ({ page }) => {
  await start(page);
  await openFeedback(page);
  await expect(postButton(page)).toBeEnabled();
  await page.evaluate(() => (window.feedbackDraftFailure = "FEEDBACK_DRAFT_UNAVAILABLE"));
  await dialog(page).getByLabel("Feedback type").selectOption("other");
  await title(page).fill("Moonrise");
  await dialog(page).getByLabel("Body", { exact: true }).fill("Fictional text");
  await expect(notice(page)).toContainText("Could not save the draft on this computer.");
  await page.evaluate(() => (window.feedbackDraftFailure = undefined));
  await title(page).fill("Moonset");
  await expect(notice(page)).toHaveText("");
  await page.evaluate(() => (window.feedbackDraftFailure = "FEEDBACK_DRAFT_UNAVAILABLE"));
  await post(page);
  await expect(dialog(page).getByText("Posted as issue #482")).toBeVisible();
});

test("a damaged draft leaves a working empty form", async ({ page }) => {
  await start(page);
  await page.evaluate(() => (window.feedbackDraftFailure = "FEEDBACK_DRAFT_DAMAGED"));
  await openFeedback(page);
  await expect(notice(page)).toHaveText("Could not restore your saved draft.");
  await page.evaluate(() => (window.feedbackDraftFailure = undefined));
  await title(page).fill("Moonrise");
  await expect.poll(() => savedDraft(page)).toContain("Moonrise");
  await expect(notice(page)).toHaveText("");
});

test("a draft that cannot be read now is not overwritten", async ({ page }) => {
  await start(page);
  await compose(page);
  await close(page);
  await expect.poll(() => savedDraft(page)).not.toBeNull();
  const saved = await savedDraft(page);
  await page.evaluate(() => (window.feedbackDraftFailure = "FEEDBACK_DRAFT_UNAVAILABLE"));
  await openFeedback(page);
  await expect(notice(page)).toContainText("Could not read your saved draft.");
  await expect(title(page)).toBeDisabled();
  await expect(postButton(page)).toBeDisabled();
  await expect(discard(page)).toBeEnabled();
  await page.evaluate(() => (window.feedbackDraftFailure = undefined));
  expect(await savedDraft(page)).toBe(saved);
  await notice(page).getByRole("button", { name: "Try again" }).click();
  await expect(title(page)).toHaveValue("Moonrise at the observatory");
  await expect(postButton(page)).toBeEnabled();
});

test("adding a lost public file again keeps the unconfirmed report", async ({ page }) => {
  await start(page, ["HOLD"]);
  await compose(page);
  await drop(page, "public.bin", 2);
  await row(page, "public.bin").getByRole("switch").uncheck();
  await expect(row(page, "public.bin")).toContainText("Public");
  await loseAnswer(page);
  const [first] = await requests(page);
  await expect.poll(() => savedDraft(page)).toContain(first.header.requestId as string);
  await page.evaluate(() => {
    const saved = JSON.parse(sessionStorage.getItem("feedback-draft-general")!);
    for (const digest of Object.keys(saved.files)) saved.files[digest] = null;
    sessionStorage.setItem("feedback-draft-general", JSON.stringify(saved));
  });
  await start(page);
  await openFeedback(page);
  await expect(notice(page)).toContainText(earlierUnconfirmed);
  await expect(notice(page).getByRole("button")).toHaveCount(0);
  await drop(page, "public.bin", 2);
  await row(page, "public.bin").getByRole("switch").uncheck();
  await expect(notice(page)).toContainText(unconfirmedDraft);
  await notice(page).getByRole("button", { name: "Try again" }).click();
  await expect(receipt(page)).toBeVisible();
  const [again] = await requests(page);
  expect(again.header.requestId).toBe(first.header.requestId);
  expect(again.data).toEqual(first.data);
});

test("a late receipt leaves the draft that replaced its report", async ({ page }) => {
  await start(page, ["HOLD"]);
  await compose(page);
  await loseAnswer(page);
  await discard(page).click();
  await dialog(page).getByLabel("Feedback type").selectOption("other");
  await title(page).fill("Moonset");
  await page.evaluate(() => window.feedbackAnswer!());
  await expect.poll(() => savedDraft(page)).toContain("Moonset");
  await expect(receipt(page)).toHaveCount(0);
  await expect(postButton(page)).toBeEnabled();
  await expect(title(page)).toHaveValue("Moonset");
});

test("a receipt that arrives after the form closed is shown when it opens", async ({ page }) => {
  await start(page, ["HOLD"]);
  await compose(page);
  await loseAnswer(page);
  await close(page);
  await page.evaluate(() => window.feedbackAnswer!());
  await openFeedback(page);
  await expect(receipt(page)).toContainText("Posted as issue #482");
  await expect.poll(() => savedDraft(page)).toBeNull();
  expect(await sentCount(page)).toBe(1);
});

test("a receipt that arrives after the form reopened ends its draft", async ({ page }) => {
  await start(page, ["HOLD"]);
  await compose(page);
  await loseAnswer(page);
  await close(page);
  await openFeedback(page);
  await expect(notice(page)).toContainText(unconfirmedDraft);
  await page.evaluate(() => window.feedbackAnswer!());
  await expect(receipt(page)).toContainText("Posted as issue #482");
  await expect.poll(() => savedDraft(page)).toBeNull();
});

test("a draft that is changed back to its posted version is not posted again", async ({ page }) => {
  await start(page, ["HOLD"]);
  await compose(page);
  await loseAnswer(page);
  await title(page).fill("A revised title");
  await page.evaluate(() => window.feedbackAnswer!());
  await expect(notice(page)).toContainText("An earlier version was posted as issue #482.");
  await expect.poll(() => savedDraft(page)).toContain('"issueNumber":482');
  await start(page);
  await openFeedback(page);
  await expect(notice(page)).toContainText("An earlier version was posted as issue #482.");
  await title(page).fill("Moonrise at the observatory");
  await postButton(page).click();
  await expect(receipt(page)).toContainText("Posted as issue #482");
  expect(await sentCount(page)).toBe(0);
});

test("discarding while the local preview loads keeps the form usable", async ({ page }) => {
  await start(page);
  await compose(page);
  await close(page);
  await start(page, [], {}, { holdPreview: true });
  await openFeedback(page);
  await expect(notice(page)).toHaveText(restoredMessage);
  await discard(page).click();
  await expect(title(page)).toHaveValue("");
  await page.evaluate(() => window.feedbackPreviewReady!());
  await expect(postButton(page)).toBeEnabled();
});

test("a file that is still being read when the form closes stays in the draft", async ({
  page,
}) => {
  await start(page);
  await compose(page);
  await dialog(page).evaluate((form) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([new Uint8Array(500_000)], "notes.bin"));
    form.dispatchEvent(new DragEvent("drop", { bubbles: true, dataTransfer: transfer }));
    form.querySelector<HTMLButtonElement>('[aria-label="Close"]')!.click();
  });
  await expect.poll(() => savedDraft(page)).toContain("notes.bin");
  await expect(dialog(page)).toHaveCount(0);
  await openFeedback(page);
  await expect(row(page, "notes.bin")).toBeVisible();
});

test("an error report has a draft of its own", async ({ page }) => {
  await start(page);
  await compose(page);
  await close(page);
  const reportError = async () => {
    await page.evaluate(() =>
      window.TauriBridge.event.emit("capture-status", {
        isError: true,
        message: "Screen capture failed",
        faultCode: "CAPTURE_FAILED",
        feedbackToken: "17/5",
      }),
    );
    await page.getByRole("button", { name: "Report error" }).click();
  };
  await reportError();
  await expect(dialog(page).getByLabel("Feedback type")).toHaveValue("error");
  await expect(title(page)).toHaveValue("");
  await title(page).fill("Capture failure");
  await close(page);
  await reportError();
  await expect(title(page)).toHaveValue("Capture failure");
  await discard(page).click();
  await expect(dialog(page).getByLabel("Feedback type")).toHaveValue("error");
  await close(page);
  await openFeedback(page);
  await expect(title(page)).toHaveValue("Moonrise at the observatory");
});

for (const width of [1080, 380]) {
  test(`the restored draft fits in Chinese at ${width} pixels`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 720 });
    await start(page, ["HOLD"], {}, { preview, uiLanguage: "zh-CN" });
    await page.getByRole("button", { name: "反馈", exact: true }).click();
    const form = page.getByRole("dialog", { name: "反馈", exact: true });
    await form.getByLabel("反馈类型").selectOption("subtitles");
    await form.getByLabel("问题标题").fill("月出那一幕的最后一句字幕出现两次");
    await form.getByLabel("正文", { exact: true }).fill("天文台的角色换人说话时，最后一句会重复。");
    const strip = form.locator(".feedback-draft-notice");
    const shoot = (name: string) =>
      page.screenshot({ path: info.outputPath(`${name}-${width}.png`), animations: "disabled" });
    const fits = () =>
      form.evaluate((node) =>
        [node, ...node.querySelectorAll(".feedback-draft-notice p, .feedback-footer-row")].every(
          (part) => part.scrollWidth <= part.clientWidth,
        ),
      );
    await form.getByRole("button", { name: "关闭", exact: true }).click();
    await page.getByRole("button", { name: "反馈", exact: true }).click();
    await expect(strip).toHaveText("已恢复上次没发布的草稿。");
    await expect(form.getByRole("button", { name: "丢弃草稿" })).toBeVisible();
    expect(await fits()).toBe(true);
    await shoot("restored");
    await form.getByRole("button", { name: "发布到 GitHub" }).click();
    const sheet = page.getByRole("dialog", { name: "发布这条反馈？" });
    await sheet.getByRole("button", { name: "发布", exact: true }).click();
    await expect.poll(() => sentCount(page)).toBe(1);
    await sheet.getByRole("button", { name: "停止", exact: true }).click();
    await sheet.getByRole("button", { name: "返回", exact: true }).click();
    await expect(strip).toContainText("没能确认这条反馈是否已发布。");
    expect(await fits()).toBe(true);
    await shoot("unconfirmed");
  });
}
