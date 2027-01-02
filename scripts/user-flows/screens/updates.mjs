// How to reach each screen of docs/user-flows/updates.json in the real app.
// A key is a node id. The release notes are the published ones, in the form that
// the update feed gives them.

import { readFile } from "node:fs/promises";
import path from "node:path";
import { formatUpdateFeedNotes } from "../../../src/ui/update-notes.ts";
import {
  home,
  homeScreen,
  islandShows,
  onFilm,
  overlay,
  session,
  SESSION,
  starting,
  tourPage,
  translated,
} from "../app-states.mjs";
import { fail, PENDING, repositoryRoot } from "../native-app.mjs";
import { UPDATE } from "../sketches/updates.mjs";

export { sketches } from "../sketches/updates.mjs";

const { from: OLD, to: NEW } = UPDATE;
const PACKAGE_BYTES = 118_000_000;
const NPU_BYTES = 112_588_240;
const LATEST = "https://github.com/PeterShanxin/Meowcal-Sub/releases/latest/download/latest.json";
const STORE = "com.meowcal.sub.store";
const PORTABLE = "com.meowcal.sub.portable";

async function release(rid, version = NEW) {
  const file = path.join(repositoryRoot, `docs/releases/v${version}.md`);
  return { rid, version, body: formatUpdateFeedNotes(await readFile(file, "utf8")) };
}

// This user has translated before, so Home also offers the last areas.
const used = {
  get_display_context: () => ({
    multipleDisplays: false,
    region: null,
    lastAreas: true,
    captureBorder: false,
  }),
};
const translating = { is_translation_running: () => true, get_active_reader: () => null };

/** The old version. It checked less than a day ago, so only the user starts a check. */
const checkedToday = (c, { answers, settings, ...options } = {}) =>
  home(c, {
    version: OLD,
    ...options,
    answers: { ...used, ...answers },
    settings: { autoCheckUpdates: true, lastUpdateCheckTimeMs: Date.now(), ...settings },
  });

/** The old version, whose check at startup finds an update. */
async function updateFound(c, { answers, ...options } = {}) {
  const app = await checkedToday(c, {
    ...options,
    settings: { lastUpdateCheckTimeMs: null },
    answers: { check_update: () => release(1), ...answers },
  });
  await app.page.locator(".app-nav .nav-indicator").waitFor();
  return app;
}

const openPage = (app, name) =>
  app.page.locator(".app-nav .nav-button", { hasText: app.say(name) }).click();

async function openSection(app, name) {
  await openPage(app, "Settings");
  await app.page.locator(".settings-nav-item", { hasText: app.say(name) }).click();
}

const scrollTo = (app, selector) =>
  app.page
    .locator(selector)
    .first()
    .evaluate((element) => element.scrollIntoView({ block: "start" }));

/** Settings, About, from the top, where the installed version is. */
async function openAbout(app) {
  await openSection(app, "About");
  await app.page.locator(".about").waitFor();
  return app;
}

/** The same page, scrolled to the Updates group so that the notes show. */
async function openNews(app) {
  await openAbout(app);
  await scrollTo(app, ".about > .group-label");
  return app;
}

const updateRow = (app) => app.page.locator(".about > .group-label + .list > .list-row").first();

const about = (options) => async (c) => (await openAbout(await checkedToday(c, options))).picture();
const aboutFound = (options) => async (c) =>
  (await openAbout(await updateFound(c, options))).picture();
const news = (options) => async (c) => (await openNews(await updateFound(c, options))).picture();

/** The page after a click on Check for updates. */
async function checked(c, headline, options) {
  const app = await openAbout(await checkedToday(c, options));
  await app.press("Check for updates");
  await updateRow(app).getByText(app.say(headline)).waitFor();
  return app;
}
const checkedScreen = (headline, options) => async (c) =>
  (await checked(c, headline, options)).picture();

/** Opens the summary of the details, and shows the notes from their start. */
async function openNotes(app) {
  await app.page.locator(".update-notes-more summary").click();
  await scrollTo(app, ".update-notes");
}

/** Starts the update. The download stays open until the recipe ends it. */
async function installing(c, { answers, ...options } = {}) {
  const app = await openAbout(
    await updateFound(c, {
      ...options,
      answers: {
        prepare_for_update: () => null,
        finish_update: () => null,
        download_update: () => PENDING,
        install_update: () => PENDING,
        ...answers,
      },
    }),
  );
  await app.press("Download and install");
  return app;
}

/** Brings the bar to `percent`. A download that goes on already has `kept` percent. */
async function received(app, percent, kept = 0) {
  const bytes = (share) => Math.round((PACKAGE_BYTES * share) / 100);
  await app.page.waitForFunction(() => globalThis.nativeSide.channel);
  await app.send({
    event: "Started",
    data: { contentLength: PACKAGE_BYTES, received: bytes(kept) },
  });
  await app.send({ event: "Progress", data: { chunkLength: bytes(percent - kept) } });
  await app.sees("{percent}% downloaded", { percent });
}

/** GitHub stops at 64%, and `mirror` answers for the rest. */
async function cutOff(c, mirror) {
  let stop;
  const stopped = new Promise((_, reject) => (stop = () => reject(DOWNLOAD_FAILED)));
  stopped.catch(() => {});
  let asked;
  const second = new Promise((resolve) => (asked = resolve));
  const app = await installing(c, {
    answers: {
      check_mirror_update: () => release(2),
      download_update: ({ rid }) => {
        if (rid === 1) return stopped;
        asked();
        return mirror();
      },
    },
  });
  await received(app, 64);
  stop();
  await second;
  return app;
}

const failedUpdate = (headline, answers) => async (c) => {
  const app = await installing(c, { answers });
  await app.sees(headline);
  return app.picture();
};

const DOWNLOAD_FAILED = "Could not download the update. Check your connection and try again.";

export const screens = {
  // Find the new version
  "old-home": homeScreen({ version: OLD, answers: used }),
  "home-dot": async (c) => (await updateFound(c)).picture(),
  "settings-dot": async (c) => {
    const app = await updateFound(c);
    await openPage(app, "Settings");
    await app.page.locator(".settings-nav .nav-indicator").waitFor();
    return app.picture();
  },
  "dot-while-translating": async (c) => (await updateFound(c, { answers: translating })).picture(),
  "about-idle": about(),
  "auto-off": async (c) => {
    const app = await openAbout(await checkedToday(c));
    const control = app.page.locator(".about input[role=switch]");
    await control.click();
    await app.page.locator(".about input[role=switch]:not(:checked)").waitFor();
    return app.picture();
  },
  checking: checkedScreen("Checking for updates…", {
    answers: { check_update: () => PENDING },
  }),
  "up-to-date": checkedScreen("Meowcal Sub is up to date"),
  "check-failed": checkedScreen("Update check failed", {
    answers: {
      check_update: fail(`error sending request for url (${LATEST})`),
      check_mirror_update: fail("Could not check the update mirror. Try again."),
    },
  }),

  // Read what is new
  "about-available": news(),
  "notes-more": async (c) => {
    const app = await openAbout(await updateFound(c));
    await openNotes(app);
    return app.picture();
  },
  "long-notes": async (c) => {
    const app = await openAbout(
      await updateFound(c, {
        version: "0.17.0",
        answers: { check_update: () => release(1, "0.18.0") },
      }),
    );
    await openNotes(app);
    return app.picture();
  },
  // 0.18.0 is the oldest version with this page, so the skipped version is 0.18.1.
  "skipped-versions": aboutFound({
    answers: { check_update: () => release(1, "0.18.2") },
  }),
  "msi-note": news({ answers: { installed_from_msi: () => true } }),
  "no-notes": async (c) => {
    const app = await openAbout(
      await checkedToday(c, {
        answers: { check_update: () => release(1) },
      }),
    );
    await app.press("Check for updates");
    await app.page.locator(".update-available-row").waitFor();
    await app.page.reload();
    await app.page.locator(".app-nav .nav-indicator").waitFor();
    return (await openNews(app)).picture();
  },

  // Download and install
  connecting: async (c) => {
    const app = await installing(c);
    await app.sees("Download size unknown; this may take a moment.");
    return app.picture();
  },
  downloading: async (c) => {
    const app = await installing(c);
    await received(app, 42);
    return app.picture();
  },
  installing: async (c) => {
    const app = await installing(c);
    await received(app, 100);
    await app.send({ event: "Finished" });
    await app.sees("Meowcal Sub will close and reopen on its own.");
    return app.picture();
  },
  preparing: async (c) => {
    const app = await installing(c, { answers: { prepare_for_update: () => PENDING } });
    await app.sees("Preparing update…");
    return app.picture();
  },
  "cannot-stop": failedUpdate("Update preparation failed", {
    ...translating,
    prepare_for_update: fail("Capture is still stopping. Please retry Stop."),
  }),
  "home-during-download": async (c) => {
    const app = await installing(c, { answers: translating });
    await received(app, 42);
    await openPage(app, "Home");
    await app.sees("Use last areas");
    return app.picture();
  },
  "mirror-download": async (c) => {
    const app = await cutOff(c, () => PENDING);
    await received(app, 70, 64);
    return app.picture();
  },
  "download-failed": async (c) => {
    const app = await cutOff(c, fail(DOWNLOAD_FAILED));
    await app.sees("Continue download");
    return app.picture();
  },
  "verification-failed": failedUpdate("Update verification failed", {
    check_mirror_update: () => release(2),
    download_update: fail("UPDATE_UNVERIFIED"),
  }),
  "installer-not-started": async (c) => {
    let finish;
    const downloaded = new Promise((resolve) => (finish = resolve));
    const app = await installing(c, {
      answers: {
        download_update: () => downloaded,
        install_update: fail("Could not start the update installer. Try again."),
      },
    });
    await received(app, 100);
    await app.send({ event: "Finished" });
    finish(100);
    await app.sees("Installer failed to start");
    return app.picture();
  },

  // First start of the new version
  "new-home": homeScreen({ version: NEW, answers: used }),
  "new-about": about({ version: NEW }),
  "new-preparing": async (c) => {
    const app = await overlay(c);
    await app.emit("overlay-preparing", { requestId: "flow", elapsedMs: 5200 });
    return onFilm(c, app);
  },
  "new-translation": async (c) => {
    const app = await session(c);
    await translated(app, c);
    await islandShows(app, "controls");
    return onFilm(c, app);
  },
  "new-themes": async (c) => {
    const app = await home(c, { answers: used, settings: { appearance: { theme: "midnight" } } });
    await app.page.locator(".theme-notice").waitFor();
    return app.picture();
  },
  "usage-question": async (c) => {
    const app = await home(c, {
      answers: {
        ...used,
        usage_status: ({ prompt }) => ({
          available: true,
          enabled: false,
          ask: prompt,
          installation_consent: false,
          lines_consent: false,
        }),
      },
    });
    await app.page.locator(".invite-card").waitFor();
    return app.picture();
  },
  "usage-update": async (c) => {
    const app = await home(c, {
      settings: { appearance: { notice: "shown" } },
      answers: {
        ...used,
        usage_status: () => ({
          available: true,
          enabled: true,
          ask: false,
          installation_consent: true,
          lines_consent: false,
        }),
      },
    });
    await app.page.locator(".usage-update").waitFor();
    return app.picture();
  },
  "npu-offer": async (c) => {
    const app = await starting(c, {
      ...used,
      automatic_profile: () => ({
        offer: true,
        canDownload: true,
        canCalibrate: false,
        downloadBytes: NPU_BYTES,
        selected: null,
      }),
    });
    await app.page.locator("#acceleration-offer[open]").waitFor();
    return app.picture();
  },
  "speed-test": async (c) => {
    const app = await starting(c, {
      ...used,
      refresh_engine_status: () => ({ phase: "notRunning" }),
      make_engine_ready: () => PENDING,
    });
    await app.listens("engine-ready-progress");
    await app.emit("engine-ready-progress", "Automatic trial: 1/2");
    await app.sees("Testing translation performance · option {part} of {total}", {
      part: 1,
      total: 2,
    });
    return app.picture();
  },
  "tour-after-update": tourPage(3, 1, async (app) => {
    await app.listens("translation-exited");
    await app.emit("translation-update", { ...SESSION, displayState: "translated" });
    await app.emit("translation-exited", { returnHome: true });
  }),
  "needs-repair": homeScreen({
    answers: {
      feedback_preview: () => PENDING,
      get_engine_status: () => ({ phase: "notInstalled", serviceRunning: false }),
      refresh_engine_status: () => ({ phase: "notInstalled", serviceRunning: false }),
    },
  }),

  // The portable version
  "portable-available": aboutFound({
    identifier: PORTABLE,
    answers: { check_portable_update: () => NEW },
  }),
  "portable-check-failed": checkedScreen("Update check failed", {
    identifier: PORTABLE,
    answers: { check_portable_update: fail("Could not check for portable updates. Try again.") },
  }),
  "portable-open-failed": async (c) => {
    const app = await openAbout(
      await updateFound(c, {
        identifier: PORTABLE,
        answers: {
          check_portable_update: () => NEW,
          open_portable_update: fail("Could not open the portable download. Try again."),
        },
      }),
    );
    await app.press("Download portable ZIP");
    await app.sees("Couldn’t open the download page");
    return app.picture();
  },
  "portable-old-window": async (c) => {
    const answers = { check_portable_update: () => NEW };
    return (await updateFound(c, { identifier: PORTABLE, answers })).picture();
  },

  // The Microsoft Store version
  "store-available": aboutFound({
    identifier: STORE,
    answers: { check_store_update: () => true },
  }),
  "store-idle": about({ identifier: STORE }),
  "store-none": checkedScreen("Meowcal Sub is up to date", {
    identifier: STORE,
    answers: { check_store_update: () => false },
  }),
  "store-check-failed": checkedScreen("Update check failed", {
    identifier: STORE,
    answers: {
      check_store_update: fail("Cannot check Microsoft Store for updates right now. Try again."),
    },
  }),
  "store-open-failed": async (c) => {
    const app = await openAbout(
      await updateFound(c, {
        identifier: STORE,
        answers: {
          check_store_update: () => true,
          open_store_listing: fail("Could not open Microsoft Store. Try opening it from Start."),
        },
      }),
    );
    await app.press("Open Microsoft Store");
    await app.sees("Couldn’t open Microsoft Store");
    return app.picture();
  },
};
