import { expect, line, plate, seek, test, translate } from "./harness.mjs";

test.describe("standard HTML5 subtitles", () => {
  test.beforeEach(async ({ page, extension }) => {
    await page.goto(`${extension.origin}/player.html`);
    await page.waitForFunction(() => document.querySelector("video").readyState >= 2);
  });

  test("translates the subtitle on screen and hides the original", async ({ page, openPopup }) => {
    await seek(page, 2);
    const popup = await openPopup(page);
    await expect(popup.getByRole("combobox", { name: "Subtitle" })).toHaveValue("English");
    await expect(popup.getByRole("combobox", { name: "From" })).toHaveValue("en");
    await popup.getByRole("combobox", { name: "To" }).selectOption("zh");
    await translate(popup);

    await expect(line(page)).toHaveText("[zh] The last train leaves at nine.");
    const modes = await page.evaluate(() =>
      [...document.querySelector("video").textTracks].map(({ mode }) => mode),
    );
    expect(modes).toEqual(["hidden", "disabled"]);
  });

  test("joins a wrapped line and keeps two speakers apart", async ({ page, openPopup }) => {
    await seek(page, 7);
    const popup = await openPopup(page);
    await popup.getByRole("combobox", { name: "To" }).selectOption("zh");
    await translate(popup);
    await expect(line(page)).toHaveText("[zh] Did you bring the letter from your sister?");
    await seek(page, 12);
    await expect(line(page)).toHaveText(
      "- [zh] I left it on the kitchen table. - [zh] Then we have to go back.",
    );
  });

  test("translates while the video plays, before each line is due", async ({ page, openPopup }) => {
    await seek(page, 4);
    const popup = await openPopup(page);
    await popup.getByRole("combobox", { name: "To" }).selectOption("zh");
    await translate(popup);
    await expect(line(page)).toHaveText("[zh] The last train leaves at nine.");
    const emptyPlates = await page.evaluate(async () => {
      const video = document.querySelector("video");
      const root = document.querySelector("[data-meowcal-sub]").shadowRoot;
      let count = 0;
      const next = new Promise((resolve) => {
        const watch = () => {
          const active = video.textTracks[0].activeCues.length;
          const text = root.querySelector(".line").textContent;
          if (active && video.currentTime > 6 && !text) count += 1;
          if (text.includes("letter")) resolve();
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
    await expect(line(page)).toHaveText("[zh] Did you bring the letter from your sister?");
  });

  test("keeps the line while paused and clears it between subtitles", async ({
    page,
    openPopup,
  }) => {
    await seek(page, 2);
    const popup = await openPopup(page);
    await popup.getByRole("combobox", { name: "To" }).selectOption("zh");
    await translate(popup);
    await expect(line(page)).toHaveText("[zh] The last train leaves at nine.");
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
    await popup.getByRole("combobox", { name: "To" }).selectOption("zh");
    await translate(popup);
    await expect(line(page)).toHaveText("[zh] The last train leaves at nine.");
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
        [17, "still time"],
        [22, "doors"],
        [2, "last train"],
        [27, "next station"],
        [12, "kitchen"],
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
    await popup.getByRole("combobox", { name: "To" }).selectOption("zh");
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
    await popup.getByRole("combobox", { name: "To" }).selectOption("zh");
    await translate(popup);
    await expect(plate(page)).toBeVisible();

    await page.getByRole("button", { name: "Next video", exact: true }).click();
    await expect(line(page)).toHaveText("[zh] This is a different film.");
    await expect(page.locator("[data-meowcal-sub]")).toHaveCount(1);

    await page.getByRole("button", { name: "Next video without subtitles" }).click();
    await expect(page.locator("[data-meowcal-sub]")).toHaveCount(0);
    await expect(line(page)).toContainText("This video has no subtitles to read.", {
      timeout: 8000,
    });

    // An advertisement without subtitles must not end the session.
    await page.getByRole("button", { name: "Next video", exact: true }).click();
    await expect(line(page)).toHaveText("[zh] This is a different film.");
  });

  test("changes the look in place, stops, and gives the page its subtitles back", async ({
    page,
    openPopup,
  }) => {
    await seek(page, 2);
    let popup = await openPopup(page);
    await popup.getByRole("combobox", { name: "To" }).selectOption("zh");
    await translate(popup);
    popup = await openPopup(page);
    await expect(popup.getByRole("combobox", { name: "To" })).toBeDisabled();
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
    await popup.getByRole("combobox", { name: "To" }).selectOption("zh");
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
    await popup.getByRole("combobox", { name: "To" }).selectOption("zh");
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
    await popup.getByRole("combobox", { name: "To" }).selectOption("zh");
    await translate(popup);
    await expect(plate(page)).toBeVisible();
    await encrypt();
    await expect(line(page)).toContainText("does not work on encrypted videos");
    popup = await openPopup(page);
    await expect(popup.getByRole("heading", { name: "This video is protected" })).toBeVisible();
  });

  test("shows an error of the browser and can try again", async ({ page, openPopup }) => {
    const popup = await openPopup(page);
    await popup.getByRole("combobox", { name: "From" }).selectOption("ko");
    await popup.getByRole("combobox", { name: "To" }).selectOption("en");
    await popup.getByRole("button", { name: "Translate" }).click();
    await expect(popup.getByRole("alert")).toHaveText("Translation didn't start. Try again.");
    await expect(popup.getByRole("button", { name: "Translate" })).toBeEnabled();
  });

  test("asks for the language of a subtitle it does not know", async ({ page, openPopup }) => {
    await page.evaluate(() => {
      const video = document.querySelector("video");
      for (const element of video.querySelectorAll("track")) element.remove();
      video.addTextTrack("subtitles", "Français", "fr").mode = "showing";
    });
    const popup = await openPopup(page);
    await expect(popup.getByRole("combobox", { name: "From" })).toHaveValue("");
    await expect(popup.getByRole("button", { name: "Translate" })).toBeDisabled();
  });

  test("says which languages the browser cannot translate", async ({ page, openPopup }) => {
    const popup = await openPopup(page);
    await popup.getByRole("combobox", { name: "From" }).selectOption("ko");
    await popup.getByRole("combobox", { name: "To" }).selectOption("ja");
    await popup.getByRole("button", { name: "Translate" }).click();
    await expect(popup.getByRole("alert")).toContainText("can't translate between these languages");
  });
});

test("explains a video without subtitles and names the desktop app", async ({
  page,
  extension,
  openPopup,
}) => {
  await page.goto(`${extension.origin}/player.html?bare`);
  const popup = await openPopup(page);
  await expect(popup.getByRole("heading", { name: "No subtitles to read" })).toBeVisible();
  await expect(popup.getByRole("link", { name: "Get the desktop app" })).toBeVisible();
});

test.describe("a player that draws its own subtitles", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("https://www.youtube.com/watch?v=fixture");
  });

  test("asks for subtitles to be turned on first", async ({ page, openPopup }) => {
    const popup = await openPopup(page);
    await expect(popup.getByRole("heading", { name: "Subtitles are off" })).toBeVisible();
  });

  test("translates new captions, drops late ones, and clears after the last", async ({
    page,
    openPopup,
  }) => {
    await page.getByRole("button", { name: "CC" }).click();
    await page.evaluate(() => caption("The harbour is quiet", "tonight."));
    const popup = await openPopup(page);
    await popup.getByRole("combobox", { name: "To" }).selectOption("zh");
    await translate(popup);
    await expect(line(page)).toHaveText("[zh] The harbour is quiet tonight.");
    await expect(page.locator(".caption-window")).toHaveCSS("visibility", "hidden");

    await page.evaluate(() => caption("SLOW answer"));
    await expect(plate(page)).toBeHidden();
    await page.waitForTimeout(400);
    await page.evaluate(() => caption("Bring the lamp."));
    await expect(line(page)).toHaveText("[zh] Bring the lamp.");
    await page.waitForTimeout(1000);
    await expect(line(page)).toHaveText("[zh] Bring the lamp.");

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
    await popup.getByRole("combobox", { name: "To" }).selectOption("zh");
    await translate(popup);
    await expect(line(page)).toHaveText("[zh] We should");
    await page.evaluate(() => caption("We should leave"));
    await page.waitForTimeout(170);
    await expect(plate(page)).toBeVisible();
    await expect(line(page)).toHaveText("[zh] We should leave");
  });

  test("clears an old caption at once while new text keeps changing", async ({
    page,
    openPopup,
  }) => {
    await page.getByRole("button", { name: "CC" }).click();
    await page.evaluate(() => caption("First line."));
    const popup = await openPopup(page);
    await popup.getByRole("combobox", { name: "To" }).selectOption("zh");
    await translate(popup);
    await expect(line(page)).toHaveText("[zh] First line.");
    await page.evaluate(() => {
      let words = "Then";
      setInterval(() => caption((words += " more")), 100);
    });
    await page.waitForTimeout(60);
    await expect(line(page)).not.toHaveText("[zh] First line.");
    await expect(line(page)).toContainText("[zh] Then more", { timeout: 2000 });
  });

  test("stops with a reason when translation fails", async ({ page, openPopup }) => {
    await page.getByRole("button", { name: "CC" }).click();
    await page.evaluate(() => caption("BROKEN"));
    const popup = await openPopup(page);
    await popup.getByRole("combobox", { name: "To" }).selectOption("zh");
    await translate(popup);
    await expect(line(page)).toContainText("Translation stopped");
    await expect(page.locator(".caption-window")).toHaveCSS("visibility", "visible");
  });
});
