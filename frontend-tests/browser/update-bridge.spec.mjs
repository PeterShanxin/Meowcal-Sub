import { expect, test } from "@playwright/test";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";
import { formatUpdateFeedNotes } from "../../src/ui/update-notes.ts";
import { defaultSettings } from "../../src/ui/settings-defaults.ts";

const bridgePath = fileURLToPath(new URL("../../src/scripts/tauri-bridge.js", import.meta.url));
const updateSourcesPath = fileURLToPath(
  new URL("../../src/scripts/update-sources.js", import.meta.url),
);
const releaseNotes = readFileSync(
  new URL("../../docs/releases/v0.9.1.md", import.meta.url),
  "utf8",
);

test("About explains why an update must wait when repair is busy", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "About", exact: true }).click();
  await page.evaluate(async () => {
    const bridge = window.TauriBridge;
    bridge.updates = { check: async () => ({ version: "9.1.0", close: async () => {} }) };
    const invoke = bridge.invoke;
    bridge.invoke = async (name, args) => {
      if (name === "prepare_for_update") throw "CORE_INSTALL_BUSY";
      if (["finish_update", "record_update_check"].includes(name)) return;
      return invoke(name, args);
    };
    await document.querySelector("meowcal-app").controller.updates.check("manual");
  });
  await page.getByRole("button", { name: "Download and install" }).click();
  await expect(page.getByRole("button", { name: "Retry installation" })).toBeEnabled();
  await page.screenshot({ path: test.info().outputPath("screen.png"), animations: "disabled" });
  await expect(
    page.getByText("Wait for engine maintenance to finish, then try again."),
  ).toBeVisible();
});

test("Settings shows three formatted highlights and a version-specific full notes link", async ({
  page,
}, testInfo) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "About", exact: true }).click();
  await page.evaluate((notes) => {
    document.querySelector("meowcal-app").controller.publish({
      update: { kind: "available", version: "0.9.1", notes },
    });
  }, releaseNotes);
  const notes = page.getByRole("region", { name: /^New in / });
  await expect(notes).toHaveAccessibleName("New in 0.9.1");
  await expect(notes.getByRole("heading", { name: "New in 0.9.1" })).toBeVisible();
  await expect(notes.getByRole("listitem")).toHaveCount(3);
  await expect(notes.locator(":scope > ul strong.update-note-title")).toHaveText([
    "Keep short replies and small changes.",
    "Steadier subtitles.",
    "Confirm the right area.",
  ]);
  await expect(notes).not.toContainText("**");
  await expect(notes).not.toContainText("Download");
  await expect(notes).not.toContainText("How this release was tested");
  const link = notes.getByRole("link", { name: "Full release notes" });
  await expect(link).toHaveAttribute(
    "href",
    "https://github.com/PeterShanxin/Meowcal-Sub/releases/tag/v0.9.1",
  );
  await expect(link).toHaveAttribute("target", "_blank");
  await link.focus();
  await expect(link).toBeFocused();
  for (const width of [1280, 560]) {
    await page.setViewportSize({ width, height: 800 });
    await notes.scrollIntoViewIfNeeded();
    expect(await notes.evaluate((element) => element.scrollHeight <= element.clientHeight)).toBe(
      true,
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await notes.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("update-highlights.png") });

  await page.evaluate(() => {
    document.querySelector("meowcal-app").controller.publish({
      update: {
        kind: "available",
        version: "0.9.2",
        notes: "- **Safe.** <img src=x onerror=alert(1)>",
      },
    });
  });
  await expect(notes.locator("img")).toHaveCount(0);
  await expect(notes).toContainText("<img src=x onerror=alert(1)>");
  await expect(link).toHaveAttribute("href", /\/v0\.9\.2$/);

  await page.evaluate(() => {
    document.querySelector("meowcal-app").controller.publish({
      update: { kind: "available", version: "0.9.3", notes: null },
    });
  });
  await expect(notes.getByRole("list")).toHaveCount(0);
  await expect(link).toHaveAttribute("href", /\/v0\.9\.3$/);
  await page.evaluate(() => {
    document.querySelector("meowcal-app").controller.publish({ update: { kind: "upToDate" } });
  });
  await expect(notes).toHaveCount(0);
});

test("Settings formats inline emphasis in the shipped update and expands actual follow-on release notes", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "About", exact: true }).click();
  const raw = readFileSync(new URL("../../docs/releases/v0.11.0.md", import.meta.url), "utf8");
  const legacy =
    "- **Send a report from the app.** Choose a feedback type, describe what happened and select **Send**.\n" +
    "- **Choose what to share.** For a translation that looks wrong, you can preview the original line and its translation before attaching them.";
  async function announce(version, notes) {
    await page.evaluate(
      ({ version, notes }) => {
        document
          .querySelector("meowcal-app")
          .controller.publish({ update: { kind: "available", version, notes } });
      },
      { version, notes },
    );
  }
  const card = page.getByRole("region", { name: /^New in / });
  await announce("0.11.0", legacy);
  await expect(card.locator("strong").filter({ hasText: /^Send$/ })).toBeVisible();
  await expect(card).not.toContainText("**Send**");
  await expect(card.locator("summary")).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Download and install" })).toBeVisible();
  await expect(page.locator(".update-available-row")).toContainText("Download and install");

  await announce(
    "0.11.1",
    formatUpdateFeedNotes(raw.replace(/^# Meowcal Sub v0.11.0/m, "# Meowcal Sub v0.11.1")),
  );
  const more = card.getByText("More about this update");
  const fix = card.getByText("If a send fails, your draft stays in the form so you can try again.");
  await expect(more).toBeVisible();
  await expect(fix).not.toBeVisible();
  await more.focus();
  await expect(more).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(fix).toBeVisible();
  await expect(card.getByRole("heading", { name: "Fixes and improvements" })).toBeVisible();
  await expect(card.getByRole("link", { name: "Full release notes" })).toHaveAttribute(
    "href",
    /v0\.11\.1$/,
  );
  await expect(card).not.toContainText("SHA256SUMS");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test("the Store update row checks the Store and opens its listing instead of installing", async ({
  page,
}, testInfo) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "About", exact: true }).click();
  await page.evaluate(async () => {
    const bridge = window.TauriBridge;
    const originalInvoke = bridge.invoke;
    window.storeUpdateCalls = [];
    bridge.appIdentifier = async () => "com.meowcal.sub.store";
    bridge.invoke = async (command, args) => {
      if (command === "check_store_update" || command === "open_store_listing") {
        window.storeUpdateCalls.push(command);
        return true;
      }
      return originalInvoke(command, args);
    };
    const controller = document.querySelector("meowcal-app").controller;
    controller.publish({ ...(await controller.updates.initialState()), settingsRead: "ready" });
  });

  await expect(page.getByLabel("Automatically check for updates")).toBeChecked();
  await expect(page.locator(".update-available-row")).toHaveCount(0);
  await page.getByRole("button", { name: "Check for updates", exact: true }).click();
  await expect(page.getByText("An update is available", { exact: false })).toBeVisible();
  await expect(page.locator(".update-available-row")).toContainText("An update is available");
  await expect(page.locator(".update-badge")).toHaveText("New");
  await expect(
    page.getByRole("navigation", { name: "Main navigation" }).locator(".nav-indicator"),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Download and install" })).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("store-update-available.png") });
  await page.getByRole("button", { name: "Open Microsoft Store", exact: true }).click();
  expect(await page.evaluate(() => window.storeUpdateCalls)).toEqual([
    "check_store_update",
    "open_store_listing",
  ]);
  await page.evaluate(() => {
    document.querySelector("meowcal-app").controller.publish({
      update: { kind: "portableAvailable", version: "0.12.3" },
    });
  });
  await expect(page.locator(".update-available-row")).toContainText("Download portable ZIP");
  await page.evaluate(() => {
    document.querySelector("meowcal-app").controller.publish({ update: { kind: "upToDate" } });
  });
  await expect(page.locator(".update-available-row")).toHaveCount(0);
  await expect(
    page.getByRole("navigation", { name: "Main navigation" }).locator(".nav-indicator"),
  ).toHaveCount(0);
});

// A stand-in for the updater plugin's global API and the app's update
// commands. `github` and `mirror` say how each source behaves: "update",
// "current", "fails", or "downloadFails".
async function installUpdaterStub(page, { github, mirror, mirrorVersion = "0.9.1" }) {
  await page.setContent("<!doctype html><title>Updater bridge</title><body></body>");
  await page.evaluate(
    ({ github, mirror, mirrorVersion }) => {
      window.updateCalls = [];
      const record = (call) => window.updateCalls.push(call);
      const sources = { 3: "github", 7: "mirror" };
      const behaviour = { github, mirror };
      class Update {
        constructor(metadata) {
          this.rid = metadata.rid;
          this.version = metadata.version;
          this.body = metadata.body;
        }
        async close() {
          record({ command: "close", source: sources[this.rid] });
        }
      }
      class Channel {
        onmessage = () => {};
      }
      window.__TAURI__ = {
        core: {
          Channel,
          async invoke(command, args) {
            if (command === "check_mirror_update") {
              record({ command, args });
              if (mirror === "fails") throw new Error("Could not check the update mirror.");
              return mirror === "current"
                ? null
                : { rid: 7, version: mirrorVersion, body: "Fixes" };
            }
            if (command === "check_update") {
              record({ command, args });
              if (github === "fails") throw "error sending request for url";
              return github === "current" ? null : { rid: 3, version: "0.9.1", body: "Fixes" };
            }
            const source = sources[args.rid];
            if (command === "download_update") {
              record({ command, source, channel: args.onEvent instanceof Channel });
              if (behaviour[source] === "unverified") throw "UPDATE_UNVERIFIED";
              if (behaviour[source] === "downloadFails") {
                throw new Error(`Could not download the update from ${source}.`);
              }
              args.onEvent.onmessage({ event: "Finished" });
              return 100 + args.rid;
            }
            record({ command, source, packageRid: args.packageRid });
            return undefined;
          },
        },
        // The plugin's own check finds updates that hide the app before Windows
        // has accepted the installer, so the bridge must not use it.
        updater: { Update },
      };
    },
    { github, mirror, mirrorVersion },
  );
  await page.addScriptTag({ path: bridgePath });
  await page.addScriptTag({ path: updateSourcesPath });
}

async function checkAndInstall(page) {
  return page.evaluate(async () => {
    const outcome = { progress: [] };
    try {
      const update = await window.TauriBridge.updates.check({ timeout: 8_000 });
      outcome.version = update?.version ?? null;
      if (update) {
        await update.install((event) => outcome.progress.push(event));
        await update.close();
      }
    } catch (error) {
      outcome.error = error.message ?? error;
    }
    outcome.calls = window.updateCalls;
    return outcome;
  });
}

const githubCheck = { command: "check_update", args: { timeoutMs: 8_000 } };
const mirrorCheck = { command: "check_mirror_update", args: { timeoutMs: 8_000 } };
const downloadFrom = (source) => ({ command: "download_update", source, channel: true });

test("the app downloads the package and installs the verified bytes it kept", async ({ page }) => {
  await installUpdaterStub(page, { github: "update", mirror: "update" });
  expect(await checkAndInstall(page)).toEqual({
    version: "0.9.1",
    progress: [{ event: "Finished" }],
    calls: [
      githubCheck,
      downloadFrom("github"),
      { command: "install_update", source: "github", packageRid: 103 },
      { command: "close", source: "github" },
    ],
  });
});

test("an install that is already current on GitHub never asks the mirror", async ({ page }) => {
  await installUpdaterStub(page, { github: "current", mirror: "update" });
  expect(await checkAndInstall(page)).toEqual({
    version: null,
    progress: [],
    calls: [githubCheck],
  });
});

test("a failed GitHub check falls back to the mirror and installs from it", async ({ page }) => {
  await installUpdaterStub(page, { github: "fails", mirror: "update" });
  expect(await checkAndInstall(page)).toEqual({
    version: "0.9.1",
    progress: [{ event: "Finished" }],
    calls: [
      githubCheck,
      mirrorCheck,
      downloadFrom("mirror"),
      { command: "install_update", source: "mirror", packageRid: 107 },
      { command: "close", source: "mirror" },
    ],
  });
});

test("when both sources fail the GitHub error is the one reported", async ({ page }) => {
  await installUpdaterStub(page, { github: "fails", mirror: "fails" });
  const outcome = await checkAndInstall(page);
  expect(outcome.error).toBe("error sending request for url");
  expect(outcome.calls).toEqual([githubCheck, mirrorCheck]);
});

test("a failed GitHub download installs the same version from the mirror", async ({ page }) => {
  await installUpdaterStub(page, { github: "downloadFails", mirror: "update" });
  expect(await checkAndInstall(page)).toEqual({
    version: "0.9.1",
    progress: [{ event: "Finished" }],
    calls: [
      githubCheck,
      downloadFrom("github"),
      mirrorCheck,
      downloadFrom("mirror"),
      { command: "install_update", source: "mirror", packageRid: 107 },
      { command: "close", source: "mirror" },
      { command: "close", source: "github" },
    ],
  });
});

test("when both downloads fail, the next try starts at the mirror and then asks GitHub", async ({
  page,
}) => {
  await installUpdaterStub(page, { github: "downloadFails", mirror: "downloadFails" });
  const outcome = await page.evaluate(async () => {
    const update = await window.TauriBridge.updates.check({ timeout: 8_000 });
    const errors = [];
    for (let attempt = 0; attempt < 2; attempt += 1)
      await update.install(() => {}).catch((error) => errors.push(error.message));
    await update.close();
    return { errors, calls: window.updateCalls };
  });
  expect(outcome.errors).toEqual([
    "Could not download the update from mirror.",
    "Could not download the update from github.",
  ]);
  expect(outcome.calls).toEqual([
    githubCheck,
    downloadFrom("github"),
    mirrorCheck,
    downloadFrom("mirror"),
    downloadFrom("mirror"),
    downloadFrom("github"),
    { command: "close", source: "mirror" },
    { command: "close", source: "github" },
  ]);
});

test("retrying a failed restart from Settings does not run the installer again", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "About", exact: true }).click();
  await page.evaluate(async () => {
    const bridge = window.TauriBridge;
    const controller = document.querySelector("meowcal-app").controller;
    window.updateCalls = [];
    bridge.invoke = async () => null;
    bridge.updates = {
      check: async () => ({
        version: "1.2.3",
        notes: null,
        close: async () => {},
        install: async () => {
          window.updateCalls.push("install");
        },
      }),
      restart: async () => {
        window.updateCalls.push("restart");
        throw new Error("private");
      },
    };
    await controller.updates.check();
  });
  await page.getByRole("button", { name: "Download and install" }).click();
  const retry = page.getByRole("button", { name: "Retry restart" });
  await retry.focus();
  await page.keyboard.press("Enter");
  await expect
    .poll(() => page.evaluate(() => window.updateCalls))
    .toEqual(["install", "restart", "restart"]);
  await expect(retry).toBeEnabled();
});

test("a failed fallback cannot turn a rejected signature into a connection error", async ({
  page,
}) => {
  await installUpdaterStub(page, { github: "unverified", mirror: "downloadFails" });
  const result = await page.evaluate(async () => {
    const update = await window.TauriBridge.updates.check({ timeout: 8000 });
    const error = await update.install(() => {}).catch((error) => error);
    await update.close();
    return { error, calls: window.updateCalls };
  });
  expect(result.error).toBe("UPDATE_UNVERIFIED");
  expect(result.calls.map((call) => call.command)).toEqual([
    "check_update",
    "download_update",
    "check_mirror_update",
    "download_update",
    "close",
    "close",
  ]);
});

test("a mirror on another version never replaces the update the user chose", async ({ page }) => {
  await installUpdaterStub(page, {
    github: "downloadFails",
    mirror: "update",
    mirrorVersion: "0.9.0",
  });
  const outcome = await checkAndInstall(page);
  expect(outcome.error).toBe("Could not download the update from github.");
  expect(outcome.calls).toEqual([
    githubCheck,
    downloadFrom("github"),
    mirrorCheck,
    { command: "close", source: "mirror" },
  ]);
});

test("browser preview has no updater and identifies update diagnostics as native-only", async ({
  page,
}) => {
  await page.setContent("<!doctype html><title>Updater bridge</title><body></body>");
  await page.addScriptTag({ path: bridgePath });
  await page.addScriptTag({ path: updateSourcesPath });
  expect(
    await page.evaluate(() => ({
      browserMode: window.TauriBridge.isBrowserMode(),
      hasUpdater: Boolean(window.TauriBridge.updates),
      nativeOnly: window.TauriBridge.TAURI_ONLY_COMMANDS.includes("record_update_check"),
    })),
  ).toEqual({ browserMode: true, hasUpdater: false, nativeOnly: true });
});

test("the bridge classifies selector and overlay IPC without HTTP routes as native-only", async ({
  page,
}) => {
  await page.setContent("<!doctype html><title>Window IPC bridge</title><body></body>");
  await page.addScriptTag({ path: bridgePath });
  const commands = [
    "get_area_selection_request",
    "get_selector_snapshot",
    "complete_area_selection",
    "close_area_selector",
    "set_overlay_click_through",
    "feedback_overlay_received",
    "get_subtitle_plate",
  ];
  const results = await page.evaluate(async (commands) => {
    const { invoke, TAURI_ONLY_COMMANDS } = window.TauriBridge;
    return Promise.all(
      commands.map(async (command) => ({
        command,
        nativeOnly: TAURI_ONLY_COMMANDS.includes(command),
        error: await invoke(command).catch((error) => error.message),
      })),
    );
  }, commands);
  expect(results).toEqual(
    commands.map((command) => ({
      command,
      nativeOnly: true,
      error: "Capture, translation, and native windows require the Windows app.",
    })),
  );
});

test("About tells an MSI installation that its first update asks Windows twice", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "About", exact: true }).click();
  const publish = (patch) =>
    page.evaluate(
      (patch) => document.querySelector("meowcal-app").controller.publish(patch),
      patch,
    );
  const note = page.locator(".update-msi-note");

  await publish({ installedFromMsi: true, update: { kind: "upToDate" } });
  await expect(note).toHaveCount(0);
  await publish({ update: { kind: "available", version: "0.18.0", notes: "Fixes" } });
  await expect(note).toContainText("Later updates don't ask");
  await publish({ installedFromMsi: false });
  await expect(note).toHaveCount(0);
});

test("each Settings section starts at the top without resetting during a refresh", async ({
  page,
}, testInfo) => {
  await page.route("**/api/settings", (route) => route.fulfill({ json: defaultSettings }));
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const nav = page.getByRole("navigation", { name: "Settings sections" });
  const about = nav.getByRole("button", { name: /^About/ });
  const translation = nav.getByRole("button", { name: "Translation", exact: true });
  const screen = page.locator(".screen");
  await about.click();
  const raw = readFileSync(new URL("../../docs/releases/v0.19.0.md", import.meta.url), "utf8");
  await page.evaluate((notes) => {
    document.querySelector("meowcal-app").controller.publish({
      update: { kind: "available", version: "0.19.0", notes },
    });
  }, formatUpdateFeedNotes(raw));
  await page.getByText("More about this update").click();

  await screen.evaluate((element) => (element.scrollTop = 350));
  const initial = await screen.evaluate((element) => element.scrollTop);
  expect(initial).toBeGreaterThan(0);
  await page.evaluate(async () => {
    const app = document.querySelector("meowcal-app");
    app.requestUpdate();
    await app.updateComplete;
  });
  expect(await screen.evaluate((element) => element.scrollTop)).toBe(initial);

  await translation.evaluate((element) => element.focus({ preventScroll: true }));
  await page.keyboard.press("Enter");
  await expect(translation).toHaveAttribute("aria-current", "page");
  await expect(translation).toBeFocused();
  await expect.poll(() => screen.evaluate((element) => element.scrollTop)).toBe(0);
  await page.screenshot({ path: testInfo.outputPath("settings-section-top.png") });

  const translateAnyText = page.getByRole("switch", { name: /^Translate any text/ });
  await translateAnyText.evaluate((element) => element.scrollIntoView({ block: "center" }));
  expect(await screen.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/settings") && response.request().method() === "POST",
  );
  await translateAnyText.click();
  await saved;
  await expect(translateAnyText).toBeChecked();
  expect(await screen.evaluate((element) => element.scrollTop)).toBeGreaterThan(0);
  await about.evaluate((element) => element.focus({ preventScroll: true }));
  await page.keyboard.press("Enter");
  await expect(about).toHaveAttribute("aria-current", "page");
  await expect(about).toBeFocused();
  await expect.poll(() => screen.evaluate((element) => element.scrollTop)).toBe(0);
  await page.keyboard.press("Tab");
  await expect(page.locator(".settings-pane").getByRole("link", { name: /GitHub/ })).toBeFocused();
});

test("release-note emphasis stays inline in the actual v0.19.0 notes", async ({
  page,
}, testInfo) => {
  await page.route("**/api/settings", (route) => route.fulfill({ json: defaultSettings }));
  await page.goto("/");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "About", exact: true }).click();
  const raw = readFileSync(new URL("../../docs/releases/v0.19.0.md", import.meta.url), "utf8");
  await page.evaluate((notes) => {
    document.querySelector("meowcal-app").controller.publish({
      update: { kind: "available", version: "0.19.0", notes },
    });
  }, formatUpdateFeedNotes(raw));
  const card = page.getByRole("region", { name: "New in 0.19.0" });
  await card.getByText("More about this update").click();
  const detail = card.locator(".update-notes-more li").filter({ hasText: "Use this place" });
  const emphasis = detail.locator("strong").filter({ hasText: /^Use this place$/ });
  await expect(emphasis).toHaveCSS("display", "inline");
  expect(await emphasis.evaluate((element) => getComputedStyle(element).fontSize)).toBe(
    await detail.evaluate((element) => getComputedStyle(element).fontSize),
  );
  await expect(detail.locator(".update-note-title")).toHaveCSS("display", "block");
  await expect(detail).toContainText("Moved subtitle alerts");
  await detail.evaluate((element) => element.scrollIntoView({ block: "center" }));
  await page.screenshot({ path: testInfo.outputPath("update-notes-inline.png") });
});
