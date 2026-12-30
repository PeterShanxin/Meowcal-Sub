import { expect } from "@playwright/test";
import { clickThrough, moveCursor, openOverlay, test } from "./overlay-fixture.mjs";

const UPPER = { x: 100, y: 100, width: 300, height: 60 };
const LOWER = { x: 100, y: 400, width: 300, height: 60 };

const frame = (page, id) => page.locator(`.capture-frame[data-area="${id}"]`);
const plate = (page, id) => page.locator(`.subtitle-container[data-plate="${id}"]`);
const card = (page, id) => plate(page, id).locator(".plate-card");
const edits = (page) => page.evaluate(() => window.overlayTest.areaEdits());

async function openAreas(page) {
  await openOverlay(page, [UPPER, LOWER]);
}

// One translated line for one area, the way the backend reports it.
function say(page, areaId, text, captureId) {
  return page.evaluate(
    ([areaId, text, captureId]) => window.overlayTest.line(captureId, 400, undefined, areaId, text),
    [areaId, text, captureId],
  );
}

// Both plates showing a line, in the order the areas sit on screen.
async function sayBoth(page) {
  await say(page, 1, "Upper line", 1);
  await say(page, 2, "Lower line", 2);
  await expect(plate(page, 1)).toBeVisible();
  await expect(plate(page, 2)).toBeVisible();
}

test("two areas get two frames and two plates, and each line lands on its own plate", async ({
  page,
}) => {
  await openAreas(page);
  await expect(page.locator(".capture-frame")).toHaveCount(2);
  await expect(page.locator(".subtitle-container")).toHaveCount(2);
  await expect(frame(page, 1)).toHaveCSS("top", "100px");
  await expect(frame(page, 2)).toHaveCSS("top", "400px");
  await say(page, 2, "Lower line", 1);
  await expect(plate(page, 2).locator(".subtitle-text")).toHaveText("Lower line");
  await expect(plate(page, 2)).toHaveClass(/visible/);
  // The other area said nothing, so its plate stays out of the way.
  await expect(plate(page, 1).locator(".subtitle-text")).toHaveText("");
  await expect(plate(page, 1)).toHaveClass(/hidden/);
  await expect(plate(page, 1).locator(".plate-placeholder")).toBeHidden();
  await say(page, 1, "Upper line", 2);
  await expect(plate(page, 1).locator(".subtitle-text")).toHaveText("Upper line");
  await expect(plate(page, 2).locator(".subtitle-text")).toHaveText("Lower line");
  // A plate sits below its own area.
  const upper = await plate(page, 1).boundingBox();
  const lower = await plate(page, 2).boundingBox();
  expect(upper.y).toBe(170);
  expect(lower.y).toBe(470);
  expect(upper).toMatchObject({ x: 100, width: 300 });
});

test("an area the backend drops loses its frame and its plate", async ({ page }) => {
  await openAreas(page);
  await sayBoth(page);
  await page.evaluate(() =>
    window.overlayTest.setAreas([{ id: 1, ...{ x: 100, y: 100, width: 300, height: 60 } }]),
  );
  await expect(page.locator(".capture-frame")).toHaveCount(1);
  await expect(page.locator(".subtitle-container")).toHaveCount(1);
  await expect(plate(page, 1).locator(".subtitle-text")).toHaveText("Upper line");
});

test("dragging one plate onto another marks the drop and merges on release", async ({ page }) => {
  await openAreas(page);
  await sayBoth(page);
  const dragged = plate(page, 1);
  const target = plate(page, 2);
  const start = await card(page, 1).boundingBox();
  const resting = await target.boundingBox();
  await page.mouse.move(start.x + 20, start.y + 15);
  await page.mouse.down();
  await page.mouse.move(start.x + 20, start.y + 120, { steps: 6 });
  // Still in open space: nothing is a drop target yet.
  await expect(dragged).toHaveAttribute("data-moving", "");
  await expect(target).not.toHaveAttribute("data-drop", /.*/);
  await expect(dragged).not.toHaveAttribute("data-merging", /.*/);
  await page.mouse.move(resting.x + resting.width / 2, resting.y + resting.height / 2, {
    steps: 12,
  });
  await expect(target).toHaveAttribute("data-drop", "");
  await expect(dragged).toHaveAttribute("data-merging", "");
  // The plate being dropped on must stay where it is: it is the target, not an obstacle.
  expect(await target.boundingBox()).toEqual(resting);
  await page.mouse.move(resting.x + resting.width / 2 + 2, resting.y + 4);
  expect(await target.boundingBox()).toEqual(resting);
  expect(await edits(page)).toEqual([]);
  await page.mouse.up();
  await expect.poll(() => edits(page)).toEqual([{ kind: "merge", from: 1, into: 2 }]);
  // One plate now carries both lines, the upper area's line first.
  await expect(page.locator(".subtitle-container")).toHaveCount(1);
  await expect(page.locator(".subtitle-container .subtitle-text:not([hidden])")).toHaveText([
    "Upper line",
    "Lower line",
  ]);
  await expect(page.locator("[data-drop], [data-merging]")).toHaveCount(0);
});

test("letting go over open space pins the plate instead of merging", async ({ page }) => {
  await openAreas(page);
  await sayBoth(page);
  const start = await plate(page, 1).boundingBox();
  const grip = await card(page, 1).boundingBox();
  await page.mouse.move(grip.x + 20, grip.y + 15);
  await page.mouse.down();
  await page.mouse.move(grip.x + 420, grip.y + 75, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await edits(page)).map((edit) => edit.kind)).toEqual(["pin"]);
  expect((await edits(page))[0]).toMatchObject({ plate: 1, x: start.x + 400, y: start.y + 60 });
});

test("the merge button joins the plate to the nearest other one", async ({ page }) => {
  await openAreas(page);
  await sayBoth(page);
  await card(page, 1).hover();
  await plate(page, 1).locator(".plate-merge").click();
  await expect.poll(() => edits(page)).toEqual([{ kind: "merge", from: 1, into: 2 }]);
});

test("a merged plate offers split, and the split button sends the plate", async ({ page }) => {
  await openAreas(page);
  await page.evaluate(() =>
    window.overlayTest.setAreas([
      { id: 1, x: 100, y: 100, width: 300, height: 60, plate: 1 },
      { id: 2, x: 100, y: 400, width: 300, height: 60, plate: 1 },
    ]),
  );
  await expect(page.locator(".subtitle-container")).toHaveCount(1);
  await say(page, 1, "Upper line", 1);
  await say(page, 2, "Lower line", 2);
  const merged = plate(page, 1);
  await expect(merged).toBeVisible();
  await merged.locator(".plate-card").hover();
  await expect(merged.locator(".plate-split")).toBeVisible();
  // Nothing else is left to merge with.
  await expect(merged.locator(".plate-merge")).toBeHidden();
  await merged.locator(".plate-split").click();
  await expect.poll(() => edits(page)).toEqual([{ kind: "split", plate: 1 }]);
  await expect(page.locator(".subtitle-container")).toHaveCount(2);
});

test("a frame's remove button sends that area's id", async ({ page }) => {
  await openAreas(page);
  const remove = frame(page, 2).locator(".frame-remove");
  await expect(remove).toBeHidden();
  await moveCursor(page, { x: 250, y: 430 });
  await page.mouse.move(250, 430);
  await expect(frame(page, 2)).toHaveAttribute("data-near", "");
  await expect(remove).toBeVisible();
  await expect(remove).toHaveAccessibleName("Remove this area");
  await remove.click();
  await expect.poll(() => edits(page)).toEqual([{ kind: "remove", id: 2 }]);
  await expect(page.locator(".capture-frame")).toHaveCount(1);
  await expect(frame(page, 1)).toBeVisible();
});

test("the add button draws a new area and sends its region", async ({ page }) => {
  await openAreas(page);
  const add = page.locator("#island-add-area");
  await page.mouse.move(120, 130);
  await expect(add).toBeVisible();
  await add.click();
  await expect(page.locator("#area-draw")).toBeVisible();
  await page.mouse.move(800, 60);
  await page.mouse.down();
  await page.mouse.move(1000, 140, { steps: 6 });
  await expect(page.locator(".area-draw-box")).toBeVisible();
  await page.mouse.up();
  await expect(page.locator("#area-draw")).toBeHidden();
  await expect
    .poll(() => edits(page))
    .toEqual([{ kind: "add", region: { x: 800, y: 60, width: 200, height: 80 } }]);
  await expect(page.locator(".capture-frame")).toHaveCount(3);
  await expect(page.locator(".subtitle-container")).toHaveCount(3);
});

test("a drawing that is too small is dropped without an edit", async ({ page }) => {
  await openAreas(page);
  await page.mouse.move(120, 130);
  await page.locator("#island-add-area").click();
  await page.mouse.move(800, 60);
  await page.mouse.down();
  await page.mouse.move(820, 70, { steps: 3 });
  await page.mouse.up();
  await expect(page.locator("#area-draw")).toBeHidden();
  expect(await edits(page)).toEqual([]);
});

test("a repeated-delete suggestion offers to stop looking there and sends ignoreSpot", async ({
  page,
}) => {
  await openAreas(page);
  const region = { x: 700, y: 300, width: 200, height: 50 };
  await page.evaluate(
    (region) =>
      window.overlayTest.emit("capture-area-suggestion", { kind: "repeatedDelete", region }),
    region,
  );
  const yes = page.locator("#island-suggest-yes");
  await expect(yes).toBeVisible();
  await expect(yes).toHaveText("Stop here");
  await expect(page.locator("#island-suggest-no")).toBeVisible();
  await expect(page.locator("#island-add-area")).toBeHidden();
  await yes.click();
  await expect.poll(() => edits(page)).toEqual([{ kind: "ignoreSpot", region }]);
  await expect(yes).toBeHidden();
});

/** Meowcal found the first area's subtitles somewhere else. */
const found = (page, region, read = true) =>
  page.evaluate((suggestion) => window.overlayTest.emit("capture-area-suggestion", suggestion), {
    kind: "movedArea",
    id: 1,
    region,
    read,
  });
const THERE = { x: 640, y: 60, width: 300, height: 80 };

test("subtitles found elsewhere are offered there and one press takes the area to them", async ({
  page,
}) => {
  await openOverlay(page, LOWER, "zh-CN");
  await page.evaluate(() => {
    const overlay = window.overlayTest;
    overlay.setAreas([{ ...overlay.snapshot.areas[0] }], [{ plate: 1, x: 50, y: 50 }]);
    overlay.line(1, 400, undefined, 1, "我们到了。");
    overlay.emit("subtitle-activity", { sessionId: 1, captureId: 2, state: "waiting" });
  });
  const island = page.locator("#translation-island");
  const yes = page.getByRole("button", { name: "使用此位置" });
  const outline = page.locator("#area-proposal");
  await expect(island).toHaveAttribute("data-state", "waiting");
  await expect(yes).toBeHidden();
  await expect(outline).toBeHidden();

  // Away from the area the pointer lets its frame fade.
  await moveCursor(page, { x: 900, y: 650 });
  await page.mouse.move(900, 650);
  await expect(page.locator("#capture-frames")).toHaveClass(/faded/, { timeout: 15_000 });

  await found(page, THERE);
  await expect(island).toContainText("字幕位置是否已更改？");
  await expect(outline).toHaveCSS("left", "640px");
  // The area in use stays in view with the island beside it. The button is at
  // the new place and covers no subtitle there.
  await expect(page.locator("#capture-frames")).toHaveClass(/faded/);
  await expect(frame(page, 1)).toHaveAttribute("data-asked", "");
  await expect(frame(page, 1)).toHaveCSS("opacity", "1");
  await expect(frame(page, 1)).toHaveCSS("left", "100px");
  const button = await yes.boundingBox();
  expect(button.y >= THERE.y + THERE.height || button.y + button.height <= THERE.y).toBe(true);
  expect(button.x).toBeGreaterThanOrEqual(THERE.x);
  const beside = await island.boundingBox();
  expect(beside.x).toBeLessThan(LOWER.x + LOWER.width);
  expect(Math.abs(beside.y - LOWER.y)).toBeLessThan(120);
  // Clicks at the new place still go to the video, except on the button.
  await moveCursor(page, { x: THERE.x + 40, y: THERE.y + 40 });
  await expect.poll(() => clickThrough(page)).toBe(true);
  await moveCursor(page, { x: button.x + button.width / 2, y: button.y + button.height / 2 });
  await expect.poll(() => clickThrough(page)).toBe(false);
  // Nothing moves before the press.
  expect(await edits(page)).toEqual([]);
  await yes.click();
  await expect.poll(() => edits(page)).toEqual([{ kind: "redraw", id: 1, region: THERE }]);
  await expect(outline).toBeHidden();
  await expect(yes).toBeHidden();
  await expect(page.locator(".capture-frame")).toHaveCount(1);
  await expect(frame(page, 1)).toHaveCSS("left", "640px");
  await expect(plate(page, 1)).not.toHaveAttribute("data-pinned", "");
  await expect(plate(page, 1).locator(".subtitle-text")).toHaveText("");
  await say(page, 1, "下一站见。", 3);
  await expect(plate(page, 1).locator(".subtitle-text")).toHaveText("下一站见。");
});

test("the found place can be turned down or drawn by hand instead", async ({ page }) => {
  await openOverlay(page, LOWER);
  const island = page.locator("#translation-island");
  const outline = page.locator("#area-proposal");
  await found(page, THERE, false);
  await expect(island).toContainText("Subtitles found elsewhere");
  await page.locator("#island-suggest-no").click();
  await expect(outline).toBeHidden();
  await expect(island).toHaveAttribute("data-state", "waiting");
  // The area stays, and the refused place is not offered again.
  const refusal = { kind: "ignoreSpot", region: THERE };
  await expect.poll(() => edits(page)).toEqual([refusal]);

  // Turning the alerts off takes an open question with it.
  await found(page, THERE, false);
  await expect(outline).toBeVisible();
  await page.evaluate(() => window.overlayTest.emit("moved-area-withdrawn"));
  await expect(outline).toBeHidden();
  await expect(island).toHaveAttribute("data-state", "waiting");

  await found(page, THERE, false);
  const redraw = page.getByRole("button", { name: "Redraw" });
  await redraw.click();
  await expect(page.locator("#area-draw")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#area-draw")).toBeHidden();
  expect(await edits(page)).toEqual([refusal]);
  await redraw.click();
  await page.mouse.move(800, 300);
  await page.mouse.down();
  await page.mouse.move(1000, 380);
  await page.mouse.up();
  await expect
    .poll(() => edits(page))
    .toEqual([
      refusal,
      { kind: "redraw", id: 1, region: { x: 800, y: 300, width: 200, height: 80 } },
    ]);
  await expect(outline).toBeHidden();
});

test("the offer goes away by itself when the area reads a subtitle again", async ({ page }) => {
  await openOverlay(page, LOWER);
  await found(page, THERE);
  const outline = page.locator("#area-proposal");
  await expect(outline).toBeVisible();
  await say(page, 1, "Back again", 3);
  await expect(outline).toBeHidden();
  await expect(page.locator("#island-suggest-yes")).toBeHidden();
});

test("the offer leaves with the island when the frame has faded", async ({ page }) => {
  await openOverlay(page, LOWER);
  await say(page, 1, "We are here", 2);
  await moveCursor(page, { x: 900, y: 650 });
  await page.mouse.move(900, 650);
  await expect(page.locator("#capture-frames")).toHaveClass(/faded/, { timeout: 15_000 });
  const island = page.locator("#translation-island");
  const outline = page.locator("#area-proposal");
  for (const answer of [
    () => page.evaluate(() => window.overlayTest.emit("moved-area-withdrawn")),
    () => say(page, 1, "Back again", 3),
  ]) {
    await found(page, THERE);
    await expect(outline).toBeVisible();
    await answer();
    await expect(island).toHaveAttribute("data-state", "hidden");
    await expect(outline).toBeHidden();
    await expect(frame(page, 1)).not.toHaveAttribute("data-asked", "");
  }
  expect(await edits(page)).toEqual([]);
});

test("the offer leaves before the island says goodbye", async ({ page }) => {
  await openOverlay(page, LOWER);
  await found(page, THERE);
  await expect(page.locator("#area-proposal")).toBeVisible();
  await page.evaluate(() => {
    window.overlayTest.emit("overlay-exit-requested");
    window.overlayTest.emit("overlay-visibility", false);
  });
  await expect(page.locator(".island-farewell")).toBeVisible();
  await expect(page.locator("#area-proposal")).toBeHidden({ timeout: 500 });
});

test("a redrawn plate starts above the box when Subtitle style says above", async ({ page }) => {
  await openOverlay(page, LOWER);
  await page.evaluate(() => {
    const overlay = window.overlayTest;
    overlay.emit("overlay-settings-updated", { plateInitialPosition: "above" });
    overlay.setAreas(overlay.snapshot.areas, [{ plate: 1, x: 50, y: 50 }]);
    overlay.line();
    overlay.emit("subtitle-activity", { sessionId: 1, captureId: 2, state: "waiting" });
  });
  await found(page, THERE);
  await page.getByRole("button", { name: "Redraw" }).click();
  // Clear of the island, whose lower edge springs around 390 as the question opens.
  await page.mouse.move(140, 396);
  await page.mouse.down();
  await page.mouse.move(390, 450);
  await page.mouse.up();
  await expect(frame(page, 1)).toHaveCSS("top", "396px");
  await expect(plate(page, 1).locator(".subtitle-text")).toHaveText("");
  await say(page, 1, "Next line", 3);
  await expect(plate(page, 1)).toBeVisible();
  const box = await plate(page, 1).boundingBox();
  expect(box.y + box.height).toBeCloseTo(386, 0);
});

test("redrawing a quiet area leaves the other area and its line in place", async ({ page }) => {
  await openAreas(page);
  await sayBoth(page);
  await page.evaluate(() =>
    window.overlayTest.emit("capture-area-suggestion", { kind: "quietArea", id: 1 }),
  );
  await expect(page.locator("#island-suggest-yes")).toHaveText("Remove");
  await page.getByRole("button", { name: "Redraw" }).click();
  await page.mouse.move(800, 60);
  await page.mouse.down();
  await page.mouse.move(1000, 140);
  await page.mouse.up();
  await expect(frame(page, 1)).toHaveCSS("left", "800px");
  await expect(frame(page, 2)).toHaveCSS("left", "100px");
  await expect(plate(page, 2).locator(".subtitle-text")).toHaveText("Lower line");
});

test("a quiet-area suggestion marks the area and its yes button removes it", async ({ page }) => {
  await openAreas(page);
  await page.evaluate(() =>
    window.overlayTest.emit("capture-area-suggestion", { kind: "quietArea", id: 2 }),
  );
  const yes = page.locator("#island-suggest-yes");
  await expect(yes).toHaveText("Remove");
  await expect(frame(page, 2)).toHaveAttribute("data-linked", "");
  await expect(frame(page, 1)).not.toHaveAttribute("data-linked", /.*/);
  await yes.click();
  await expect.poll(() => edits(page)).toEqual([{ kind: "remove", id: 2 }]);
  await expect(page.locator(".capture-frame")).toHaveCount(1);
});

test("a question about another area moves the island beside that area", async ({ page }) => {
  await openAreas(page);
  const island = page.locator("#translation-island");
  const near = async (area) => {
    const box = await island.boundingBox();
    const middle = box.y + box.height / 2;
    return Math.abs(middle - (area.y + area.height / 2)) < 160;
  };
  await expect.poll(() => near(LOWER)).toBe(true);
  await page.evaluate(() =>
    window.overlayTest.emit("capture-area-suggestion", { kind: "quietArea", id: 1 }),
  );
  await expect(page.locator("#island-suggest-yes")).toBeVisible();
  await expect(frame(page, 1)).toHaveAttribute("data-linked", "");
  await expect(frame(page, 2)).not.toHaveAttribute("data-linked", /.*/);
  await expect.poll(() => near(UPPER)).toBe(true);
  await page.locator("#island-suggest-no").click();
  await expect(frame(page, 1)).not.toHaveAttribute("data-linked", /.*/);
  await expect.poll(() => near(LOWER)).toBe(true);
});

test("dismissing a suggestion changes nothing", async ({ page }) => {
  await openAreas(page);
  await page.evaluate(() =>
    window.overlayTest.emit("capture-area-suggestion", { kind: "quietArea", id: 2 }),
  );
  await page.locator("#island-suggest-no").click();
  await expect(page.locator("#island-suggest-yes")).toBeHidden();
  expect(await edits(page)).toEqual([]);
  await expect(page.locator(".capture-frame")).toHaveCount(2);
});

test("drawn areas show their frames, and a found one waits for the areas button", async ({
  page,
}) => {
  await openAreas(page);
  await page.evaluate(() =>
    window.overlayTest.setAreas([
      { id: 1, x: 100, y: 100, width: 300, height: 60, origin: "found" },
      { id: 2, x: 100, y: 400, width: 300, height: 60 },
      { id: 3, x: 500, y: 250, width: 300, height: 60 },
    ]),
  );
  // The lowest area is the main one; the other drawn area shows beside it.
  await expect(frame(page, 2)).toHaveAttribute("data-main", "");
  await expect(frame(page, 2)).toHaveCSS("opacity", "1");
  await expect(frame(page, 3)).toHaveCSS("opacity", "1");
  await expect(frame(page, 3).locator(".resize-handle").first()).toHaveCSS(
    "pointer-events",
    "auto",
  );
  await expect(frame(page, 1)).toHaveCSS("opacity", "0");
  await expect(frame(page, 1)).toHaveCSS("pointer-events", "none");
  const all = page.getByRole("button", { name: /Show every subtitle area/ });
  await expect(all).toHaveAttribute("aria-pressed", "false");
  await all.click();
  await expect(all).toHaveAttribute("aria-pressed", "true");
  await expect(frame(page, 1)).toHaveCSS("opacity", "1");
  await expect(frame(page, 1)).toHaveCSS("pointer-events", "auto");
  await all.click();
  await expect(frame(page, 1)).toHaveCSS("opacity", "0");
});

test("a dragged plate says what letting go will do", async ({ page }) => {
  await openAreas(page);
  await sayBoth(page);
  const start = await card(page, 1).boundingBox();
  const resting = await plate(page, 2).boundingBox();
  const hint = page.locator(".plate-hint");
  await page.mouse.move(start.x + 20, start.y + 15);
  await page.mouse.down();
  await page.mouse.move(start.x + 20, start.y + 120, { steps: 6 });
  await expect(hint).toHaveText(/^Release to place it here/);
  await page.mouse.move(resting.x + resting.width / 2, resting.y + resting.height / 2, {
    steps: 12,
  });
  await expect(hint).toHaveText("Release to show these together");
  await page.mouse.up();
  await expect(hint).toBeHidden();
});
