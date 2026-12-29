import { expect, line, plate, seek, test, translate } from "./harness.mjs";

test.describe("standard HTML5 subtitles", () => {
  test.beforeEach(async ({ page, extension }) => {
    await page.goto(`${extension.origin}/player.html`);
    await page.waitForFunction(() => document.querySelector("video").readyState >= 2);
  });

  test("translates the subtitle on screen and hides the original", async ({ page, openPopup }) => {
    await seek(page, 2);
    const popup = await openPopup(page);
    await expect(popup.getByRole("combobox", { name: "Read from" })).toHaveValue("0");
    await popup.getByRole("combobox", { name: "Language" }).selectOption("zh-Hans");
    await translate(popup);

    await expect(line(page)).toHaveText("末班车九点开。");
    const modes = await page.evaluate(() =>
      [...document.querySelector("video").textTracks].map(({ mode }) => mode),
    );
    expect(modes).toEqual(["hidden", "disabled"]);
  });

  test("joins a wrapped line and keeps two speakers apart", async ({ page, openPopup }) => {
    await seek(page, 7);
    const popup = await openPopup(page);
    await popup.getByRole("combobox", { name: "Language" }).selectOption("zh-Hans");
    await translate(popup);
    await expect(line(page)).toHaveText("你把你姐姐的信带来了吗？");
    await seek(page, 12);
    await expect(line(page)).toHaveText("- 我落在厨房桌上了。 - 那我们得回去拿。");
  });

  test("translates while the video plays, before each line is due", async ({ page, openPopup }) => {
    await seek(page, 4);
    const popup = await openPopup(page);
    await popup.getByRole("combobox", { name: "Language" }).selectOption("zh-Hans");
    await translate(popup);
    await expect(line(page)).toHaveText("末班车九点开。");
    const emptyPlates = await page.evaluate(async () => {
      const video = document.querySelector("video");
      const root = document.querySelector("[data-meowcal-sub]").shadowRoot;
      let count = 0;
      const next = new Promise((resolve) => {
        const watch = () => {
          const active = video.textTracks[0].activeCues.length;
          const text = root.querySelector(".line").textContent;
          if (active && video.currentTime > 6 && !text) count += 1;
          if (text.includes("信")) resolve();
          else requestAnimationFrame(watch);
        };
        watch();
      });
      await video.play();
      await next;
      return count;
    });
    // The page can see a cue one frame before the extension's own listener has drawn it.
    expect(emptyPlates).toBeLessThanOrEqual(1);
    await page.evaluate(() => document.querySelector("video").pause());
    await page.waitForTimeout(500);
    await expect(line(page)).toHaveText("你把你姐姐的信带来了吗？");
  });

  test("keeps the line while paused and clears it between subtitles", async ({
    page,
    openPopup,
  }) => {
    await seek(page, 2);
    const popup = await openPopup(page);
    await popup.getByRole("combobox", { name: "Language" }).selectOption("zh-Hans");
    await translate(popup);
    await expect(line(page)).toHaveText("末班车九点开。");
    await page.waitForTimeout(700);
    await expect(plate(page)).toBeVisible();
    await seek(page, 5.5);
    await expect(plate(page)).toBeHidden();
  });

  test("never shows a line that is no longer current after seeking", async ({
    page,
    openPopup,
  }) => {
    await seek(page, 2);
    const popup = await openPopup(page);
    await popup.getByRole("combobox", { name: "Language" }).selectOption("zh-Hans");
    await translate(popup);
    await expect(line(page)).toHaveText("末班车九点开。");
    const wrong = await page.evaluate(async () => {
      const video = document.querySelector("video");
      const shown = () => {
        const element = document
          .querySelector("[data-meowcal-sub]")
          .shadowRoot.querySelector(".plate");
        return element.hidden ? "" : element.innerText;
      };
      const failures = [];
      for (const [time, words] of [
        [17, "来得及"],
        [22, "车门"],
        [2, "末班车"],
        [27, "下一站"],
        [12, "厨房"],
      ]) {
        video.currentTime = time;
        await new Promise((resolve) => video.addEventListener("seeking", resolve, { once: true }));
        for (let frame = 0; frame < 20; frame += 1) {
          await new Promise(requestAnimationFrame);
          if (shown() && !shown().includes(words)) failures.push([time, shown()]);
        }
      }
      return failures;
    });
    expect(wrong).toEqual([]);
  });

  test("stays above a full-screen player", async ({ page, openPopup }) => {
    await seek(page, 2);
    const popup = await openPopup(page);
    await popup.getByRole("combobox", { name: "Language" }).selectOption("zh-Hans");
    await translate(popup);
    await expect(plate(page)).toBeVisible();
    await page.bringToFront();
    await page.getByRole("button", { name: "Full screen" }).click();
    await page.waitForFunction(() => document.fullscreenElement);
    await expect(plate(page)).toBeInViewport();
    // Elements outside the full-screen one are inert, so only the pixels tell which is on top.
    const clip = await plate(page).boundingBox();
    const withPlate = await page.screenshot({ clip });
    await page.evaluate(() => {
      document.querySelector("[data-meowcal-sub]").style.opacity = "0";
    });
    expect(withPlate.equals(await page.screenshot({ clip }))).toBe(false);
  });

  test("follows the next video and says when it has no subtitles", async ({ page, openPopup }) => {
    await seek(page, 2);
    const popup = await openPopup(page);
    await popup.getByRole("combobox", { name: "Language" }).selectOption("zh-Hans");
    await translate(popup);
    await expect(plate(page)).toBeVisible();

    await page.getByRole("button", { name: "Next video", exact: true }).click();
    await expect(line(page)).toHaveText("[译] This is a different film.");
    await expect(page.locator("[data-meowcal-sub]")).toHaveCount(1);

    await page.getByRole("button", { name: "Next video without subtitles" }).click();
    await expect(page.locator("[data-meowcal-sub]")).toHaveCount(0);
    await expect(line(page)).toContainText("This video has no subtitles to read.", {
      timeout: 8000,
    });

    // An advertisement without subtitles must not end the session.
    await page.getByRole("button", { name: "Next video", exact: true }).click();
    await expect(line(page)).toHaveText("[译] This is a different film.");
  });

  test("changes the look in place, stops, and gives the page its subtitles back", async ({
    page,
    openPopup,
  }) => {
    await seek(page, 2);
    let popup = await openPopup(page);
    await popup.getByRole("combobox", { name: "Language" }).selectOption("zh-Hans");
    await translate(popup);
    popup = await openPopup(page);
    await expect(popup.getByRole("combobox", { name: "Language" })).toBeDisabled();
    await popup.getByText("Bilingual").click();
    await expect(page.locator("[data-meowcal-sub] .source")).toHaveText(
      "The last train leaves at nine.",
    );
    await popup.getByRole("button", { name: "Stop" }).click();
    await expect(page.locator("[data-meowcal-sub]")).toHaveCount(0);
    const mode = await page.evaluate(() => document.querySelector("video").textTracks[0].mode);
    expect(mode).toBe("showing");
  });

  test("gives back a subtitle that the page added later", async ({ page, openPopup }) => {
    await seek(page, 2);
    let popup = await openPopup(page);
    await popup.getByRole("combobox", { name: "Language" }).selectOption("zh-Hans");
    await translate(popup);
    await expect(plate(page)).toBeVisible();
    await page.evaluate(() => {
      document.querySelector("video").addTextTrack("subtitles", "Late", "ko").mode = "showing";
    });
    const lateMode = () => page.evaluate(() => document.querySelector("video").textTracks[2].mode);
    await expect.poll(lateMode).toBe("disabled");
    popup = await openPopup(page);
    await popup.getByRole("button", { name: "Stop" }).click();
    await expect.poll(lateMode).toBe("showing");
  });

  test("writes subtitle text as text", async ({ page, openPopup }) => {
    await seek(page, 2);
    await page.evaluate(() => {
      const cue = new VTTCue(1, 5, "&lt;img src=x onerror=document.title='run'&gt;");
      const [track] = document.querySelector("video").textTracks;
      for (const item of [...track.cues]) track.removeCue(item);
      track.addCue(cue);
    });
    const popup = await openPopup(page);
    await popup.getByRole("combobox", { name: "Language" }).selectOption("zh-Hans");
    await translate(popup);
    await expect(line(page)).toContainText("<img src=x");
    await expect(line(page).locator("img")).toHaveCount(0);
  });

  test("refuses encrypted video, also when it starts later", async ({ page, openPopup }) => {
    const encrypt = () =>
      page.evaluate(async () => {
        const access = await navigator.requestMediaKeySystemAccess("org.w3.clearkey", [
          { videoCapabilities: [{ contentType: 'video/webm; codecs="vp9"' }] },
        ]);
        await document.querySelector("video").setMediaKeys(await access.createMediaKeys());
      });
    await seek(page, 2);
    let popup = await openPopup(page);
    await popup.getByRole("combobox", { name: "Language" }).selectOption("zh-Hans");
    await translate(popup);
    await expect(plate(page)).toBeVisible();
    await encrypt();
    await expect(line(page)).toContainText("does not work on encrypted videos");
    popup = await openPopup(page);
    await expect(popup.getByRole("heading", { name: "This video is protected" })).toBeVisible();
  });
});

test.describe("a player that draws its own subtitles", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("https://www.youtube.com/watch?v=fixture");
  });

  test("translates new captions, drops late ones, and clears after the last", async ({
    page,
    openPopup,
  }) => {
    await page.getByRole("button", { name: "CC" }).click();
    await page.evaluate(() => caption("The harbour is quiet", "tonight."));
    const popup = await openPopup(page);
    await popup.getByRole("combobox", { name: "Language" }).selectOption("zh-Hans");
    await translate(popup);
    await expect(line(page)).toHaveText("[译] The harbour is quiet tonight.");
    await expect(page.locator(".caption-window")).toHaveCSS("visibility", "hidden");

    await page.evaluate(() => caption("SLOW answer"));
    await expect(plate(page)).toBeHidden();
    await page.waitForTimeout(400);
    await page.evaluate(() => caption("Bring the lamp."));
    await expect(line(page)).toHaveText("[译] Bring the lamp.");
    await page.waitForTimeout(1000);
    await expect(line(page)).toHaveText("[译] Bring the lamp.");

    await page.evaluate(() => caption());
    await expect(plate(page)).toBeHidden();
  });

  test("keeps the previous translation while an automatic caption grows", async ({
    page,
    openPopup,
  }) => {
    await page.getByRole("button", { name: "CC" }).click();
    await page.evaluate(() => caption("We should"));
    const popup = await openPopup(page);
    await popup.getByRole("combobox", { name: "Language" }).selectOption("zh-Hans");
    await translate(popup);
    await expect(line(page)).toHaveText("[译] We should");
    await page.evaluate(() => caption("We should leave"));
    await page.waitForTimeout(170);
    await expect(plate(page)).toBeVisible();
    await expect(line(page)).toHaveText("[译] We should leave");
  });

  test("clears an old caption at once while new text keeps changing", async ({
    page,
    openPopup,
  }) => {
    await page.getByRole("button", { name: "CC" }).click();
    await page.evaluate(() => caption("First line."));
    const popup = await openPopup(page);
    await popup.getByRole("combobox", { name: "Language" }).selectOption("zh-Hans");
    await translate(popup);
    await expect(line(page)).toHaveText("[译] First line.");
    await page.evaluate(() => {
      let words = "Then";
      setInterval(() => caption((words += " more")), 100);
    });
    await page.waitForTimeout(60);
    await expect(line(page)).not.toHaveText("[译] First line.");
    await expect(line(page)).toContainText("[译] Then more", { timeout: 2000 });
  });

  test("shows the original for a failed line, and stops after three", async ({
    page,
    openPopup,
  }) => {
    await page.getByRole("button", { name: "CC" }).click();
    await page.evaluate(() => caption("BROKEN once"));
    const popup = await openPopup(page);
    await popup.getByRole("combobox", { name: "Language" }).selectOption("zh-Hans");
    await translate(popup);
    await expect(line(page)).toHaveText("BROKEN once");
    await page.evaluate(() => caption("Bring the lamp."));
    await expect(line(page)).toHaveText("[译] Bring the lamp.");
    for (const text of ["BROKEN again", "BROKEN twice"]) {
      await page.evaluate((words) => caption(words), text);
      await expect(line(page)).toHaveText(text);
    }
    await page.evaluate(() => caption("BROKEN for good"));
    await expect(line(page)).toContainText("Translation stopped");
    await expect(page.locator(".caption-window")).toHaveCSS("visibility", "visible");
  });
});
