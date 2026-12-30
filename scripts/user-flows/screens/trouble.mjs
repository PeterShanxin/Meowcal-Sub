// How to reach each screen of docs/user-flows/trouble.json in the real app.
// A key is a node id. Each recipe opens its own page and returns a PNG.

/* global ClipboardEvent, DataTransfer, DragEvent */

import { readFileSync } from "node:fs";
import path from "node:path";
import sharp from "sharp";
import {
  chosen,
  home,
  islandShows,
  isChinese,
  onFilm,
  overlay,
  session,
  SESSION,
  translated,
  WINDOW,
} from "../app-states.mjs";
import { fail, PENDING, repositoryRoot } from "../native-app.mjs";
import { DESKTOP_SCALE, film, LINE, REGION } from "../scene.mjs";

export { sketches } from "../sketches/trouble.mjs";

const json = (file) => JSON.parse(readFileSync(path.join(repositoryRoot, file), "utf8"));
const APP_VERSION = json("package.json").version;
const { coreVersion: CORE_VERSION } = json("config/meowcal-core.lock.json");

const NEXT_LINE = "次の駅で降りて、海まで歩こう。";
const ENGINE_CLOSED =
  "ENGINE_START_FAILED: the translation engine closed before it was ready (exit code: 0xc0000005)";
const UNVERIFIED =
  "CORE_CORE_ASSETS_UNVERIFIED: CORE_ASSETS_UNVERIFIED: install or repair is required";
const CAPTURE_ERROR =
  "Capture failed: Failed to capture screen: All capture methods failed. Graphics Capture: Windows.Graphics.Capture error: Failed to start capture: Access is denied. (0x80070005). GDI: Failed to get device context: Access is denied. (0x80070005)";
const NPU_BYTES = 112_588_240;
const text = (c, zh, en) => (isChinese(c) ? zh : en);

// While watching

async function watching(c, options) {
  const app = await session(c, options);
  await translated(app, c);
  await islandShows(app, "controls");
  return app;
}

/** The engine gave no usable answer, and the old translation has left the screen. */
async function lineMissing(app, c, warning) {
  await translated(app, c, {
    captureId: 2,
    updateId: 2,
    translated: "",
    displayState: warning.endsWith("recovery_failed") ? "temporarilyUnavailable" : "warming",
    warnings: [`local_engine: ${warning}`, "mock: disabled"],
  });
  await translated(app, c, {
    captureId: 0,
    updateId: 3,
    original: "",
    translated: "",
    displayState: "noSubtitleText",
  });
}

async function engineStopped(c, answers) {
  const app = await watching(c, { answers });
  await lineMissing(app, c, "engine_recovery_failed");
  await islandShows(app, "engineStopped");
  return app;
}

const captureStatus = (faultCode, message) => ({
  sessionId: 1,
  usingFallback: false,
  isError: true,
  message,
  faultCode,
  feedbackToken: "1/1876",
});

async function interrupted(c, status) {
  const app = await watching(c);
  await app.emit("capture-status", status);
  await islandShows(app, "interrupted");
  return onFilm(c, app);
}

// Home

const PREVIEW = {
  snapshotId: "0f6f3c0e-5b0c-4c39-9a5e-6f6a1b1d2c3e",
  receiverOrigin: "https://feedback.example",
  version: APP_VERSION,
  windows: "Windows 11 (build 26100)",
  stages: [
    { stage: "capture", status: "ok", elapsedMs: 7, code: null },
    { stage: "ocr", status: "ok", elapsedMs: 48, code: null },
    { stage: "translation", status: "failed", elapsedMs: 3, code: "TRANSLATION_FAILED" },
  ],
};
const LOG_LINES = [
  "pipeline_cue_enqueued, session_id: 1, cue_id: 41, capture_id: 1876, source_chars: 17, depth: 1",
  'pipeline_feedback_fault, session_id: 1, capture_id: 1876, stage: "translation", code: "TRANSLATION_FAILED"',
];
const written = (kind, label, content) => ({ id: kind, kind, label, text: content });

const runtime = (c) => ({
  id: "runtime",
  kind: "runtime",
  label: "Runtime diagnostics",
  runtime: {
    schemaVersion: 1,
    appVersion: APP_VERSION,
    coreVersion: CORE_VERSION,
    channel: "direct",
    architecture: "x64",
    windowsBuild: 26100,
    recognitionProfile: "automatic",
    profileChoiceOrigin: "default",
    routingOrigin: "automatic",
    requestedReader: { kind: "embedded" },
    actualReader: { kind: "embedded" },
    languageRegistryVersion: 1,
    sourceTag: "ja",
    targetTag: isChinese(c) ? "zh-Hans" : "en",
    translationBackend: "gpu",
    backendReason: "accelerated",
    modelId: "HY-MT1.5-1.8B-Q4_K_M",
    fallbackReasons: [],
    errorCounts: { TRANSLATION_FAILED: 4 },
    latency: { recognitionMs: 48, translationMs: 410, endToEndMs: 640 },
    durationSeconds: 1284,
  },
});

/** What the native side offers to attach after a session with the Basic log level. */
const preview = (c, extra = []) => ({
  ...PREVIEW,
  materials: [
    written("log", "Session log excerpt", LOG_LINES.join("\n")),
    written(
      "path",
      "Session log path",
      "C:\\Users\\Mika\\AppData\\Roaming\\com.meowcal.sub\\logs\\meowcal-sub_prod_2026-12-20_20-02-31_9120.log",
    ),
    ...extra,
    runtime(c),
  ],
});

const atHome = async (c, { answers, ...options } = {}) => {
  const app = await home(c, {
    ...options,
    answers: { feedback_preview: () => preview(c), ...answers },
  });
  await app.page.locator(".home-action").waitFor();
  return app;
};

/** Home behind a running session. */
const running = (c, { reader = { reader: "embedded", reason: null }, answers, settings } = {}) =>
  atHome(c, {
    settings,
    answers: {
      is_translation_running: () => true,
      get_active_reader: () => ({
        ...SESSION,
        ...chosen(c),
        ...settings,
        recognition: { profile: "automatic", choiceOrigin: "default", ...reader },
      }),
      ...answers,
    },
  });

async function errorToast(app) {
  await app.page.locator(".toast.error").waitFor();
  return app.picture();
}

const runningError = (name, payload) => async (c) => {
  const app = await running(c);
  await app.listens(name);
  await app.emit(name, payload);
  return errorToast(app);
};

/** Home after a start that failed with `message`. */
async function startFails(c, message, options = {}) {
  const app = await atHome(c, {
    ...options,
    answers: {
      get_engine_status: () => ({ phase: "notRunning", serviceRunning: false }),
      refresh_engine_status: () => ({ phase: "notRunning", serviceRunning: false }),
      make_engine_ready: fail(message),
      fail_translation_preparation: () => true,
      ...options.answers,
    },
  });
  await app.page.locator(".home-action").click();
  await app.page.locator(".toast.error").waitFor();
  return app;
}

async function islandFails(c, message) {
  const app = await overlay(c);
  await app.emit("overlay-preparation-failed", { requestId: "flow", message });
  await islandShows(app, "failed");
  return onFilm(c, app);
}

async function atSettings(c, section, options) {
  const app = await atHome(c, options);
  await app.page
    .locator(".app-nav")
    .getByRole("button", { name: app.say("Settings") })
    .click();
  await app.page
    .locator(".settings-nav-item")
    .filter({ hasText: app.say(section) })
    .click();
  return app;
}

const packList = (c) => ({
  installing: null,
  packs: c.frontend.catalog.flatMap(({ tag, readers }) =>
    readers
      .filter(({ kind }) => kind === "pack")
      .map(({ id, size }) => ({ id, size, tags: [tag], installed: false, license: "Apache-2.0" })),
  ),
});

/** The language list of a PC that has the downloaded reader of `tag`. */
const withPack = (c, tag) =>
  c.frontend.catalog.map((language) =>
    language.tag === tag
      ? {
          ...language,
          readers: language.readers.map((reader) =>
            reader.kind === "pack" ? { ...reader, installed: true } : reader,
          ),
        }
      : language,
  );

const NO_CORE = {
  get_engine_status: fail("CORE_NOT_REGISTERED"),
  refresh_engine_status: fail("CORE_NOT_REGISTERED"),
  get_subtitle_languages: fail("CORE_NOT_REGISTERED"),
  get_ocr_languages: fail("CORE_NOT_REGISTERED"),
};
const NO_ENGINE = { phase: "notInstalled", serviceRunning: false };

// Check & Repair

/** The dialog as "Exit and repair" opens it. `report` can be a function of the arguments. */
async function repair(c, report, { answers, settings } = {}) {
  const app = await atHome(c, {
    settings,
    answers: {
      check_repair: typeof report === "function" ? report : () => report,
      ...answers,
    },
  });
  await app.listens("check-repair-requested");
  await app.emit("check-repair-requested", null);
  await app.page.locator("meowcal-repair dialog[open]").waitFor();
  return app;
}

async function repairResult(app) {
  await app.page.locator(".repair-results").waitFor();
  return app.picture();
}

const HEALTHY = {
  translation: { state: "healthy" },
  acceleration: { state: "notInstalled" },
  recognition: { state: "healthy", reader: "embedded" },
  recognitionPacks: [],
};
const engineFails = (detail) => ({ ...HEALTHY, translation: { state: "failed", detail } });
const NEEDS_FILES = { ...HEALTHY, translation: { state: "needsDownload" } };

async function openDetails(app) {
  await app.page.locator(".repair-results details summary").first().click();
  return app.picture();
}

const downloading = (answer) => async (c) => {
  const app = await repair(c, ({ allowDownload }) => (allowDownload ? answer : NEEDS_FILES));
  await app.press("Download needed files");
  return app;
};

/** Windows OCR reads Japanese, but Windows has no Japanese recognizer. */
const needsWindowsLanguage = (c) =>
  repair(
    c,
    {
      ...HEALTHY,
      recognition: { state: "needsLanguage", detail: "windowsLanguageMissing" },
    },
    {
      settings: compatibility(c),
      answers: { install_ocr_language: () => ({ status: "cancelled" }) },
    },
  );
const compatibility = (c) => {
  const { translation } = c.frontend.defaultSettings;
  return {
    translation: {
      ocr: { ...translation.ocr, engine: "windows", choice: "compatibility" },
      localEngine: { model: "hy-mt", timeoutMs: 30000, cpuOnly: true },
    },
  };
};

// Feedback

const form = (app) => app.page.locator("meowcal-feedback .feedback-dialog");
const show = (locator) =>
  locator.evaluate((element) => element.scrollIntoView({ block: "center" }));

async function formReady(app) {
  await form(app).locator(".feedback-attachments").waitFor();
  return app;
}

async function feedback(c, options) {
  const app = await atHome(c, options);
  await app.page.locator(".feedback-entry").click();
  return formReady(app);
}

const REPORT = {
  title: [
    "翻译引擎突然停了，修复后还是启动不了",
    "The engine stopped and does not start after a repair",
  ],
  body: [
    "看到一半，翻译引擎停了。\n\n1. 点「退出并修复」，翻译那一项写「检查失败」\n2. 重新框字幕，还是开始不了\n\n重启电脑也一样。",
    "The engine stopped in the middle of a film.\n\n1. Exit and repair says that the check failed\n2. A new start fails as well\n\nA restart of the PC did not help.",
  ],
};

const MISREAD = {
  title: ["字幕有描边时，偶尔会认错字", "Outlined subtitles are sometimes misread"],
  body: [
    "大多数时候都对。字幕换得快时，会认错一两个字。",
    "Most lines are right. When the lines change quickly, a letter or two is wrong.",
  ],
};

async function writeReport(c, options, type = "error", report = REPORT) {
  const app = await feedback(c, options);
  await form(app).locator("select").first().selectOption(type);
  await form(app)
    .locator(".feedback-title")
    .fill(text(c, ...report.title));
  await form(app)
    .locator("textarea")
    .fill(text(c, ...report.body));
  return app;
}

/** Drops files on the form, as Explorer does. Without a size, a file holds `content`. */
const drop = (app, files, target = ".feedback-attachments") =>
  form(app)
    .locator(target)
    .evaluate((element, entries) => {
      const transfer = new DataTransfer();
      for (const { name, size, content = "", type = "" } of entries)
        transfer.items.add(new File([size ? new Uint8Array(size) : content], name, { type }));
      element.dispatchEvent(
        new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: transfer }),
      );
    }, files);

const fileRow = (app, name) =>
  form(app).locator(".feedback-attachments > .feedback-file").filter({ hasText: name });

async function attach(app, file) {
  await drop(app, [file]);
  await fileRow(app, file.name).waitFor();
}

const makePublic = (app, name) => fileRow(app, name).getByRole("switch").click();

async function alertShown(app, inside = ".feedback-footer") {
  await form(app).locator(`${inside} [role=alert]`).waitFor();
  return app.picture();
}

const NOTES = { name: "repair-notes.txt", size: 1840, type: "text/plain" };

async function confirming(c, answers, prepare) {
  const app = await writeReport(c, { answers });
  await prepare?.(app);
  await app.press("Post to GitHub");
  await form(app).locator(".feedback-confirm[open]").waitFor();
  return app;
}

async function posting(c, answers, prepare) {
  const app = await confirming(c, answers, prepare);
  await form(app).locator(".feedback-confirm .primary-button").click();
  return app;
}

/** Seconds that are too many to wait for, so the first answer is the last one. */
const NO_RETRY = 86_400;

const postFails = (code, prepare) => async (c) =>
  alertShown(await posting(c, { feedback_send: fail(code) }, prepare), ".feedback-confirm");

/** The report is answered after its form closed. */
const inBackground = (answer) => async (c) => {
  let closed;
  const form = new Promise((resolve) => (closed = resolve));
  const app = await posting(c, { feedback_send: () => form.then(answer) });
  await app.press("Post in background");
  closed();
  await app.page.locator(".toast").waitFor();
  return app.picture();
};

async function attachPublic(app) {
  await attach(app, NOTES);
  await makePublic(app, NOTES.name);
  await fileRow(app, NOTES.name).getByText(app.say("Public (anyone can download)")).waitFor();
}

const ISSUE = 672;
const day = (month, date) => Date.UTC(2026, month - 1, date, 12);
const history = (c) => [
  {
    issueNumber: 655,
    title: text(
      c,
      "两个人对话时，第二句字幕经常没翻",
      "The second line of a dialogue is often skipped",
    ),
    type: "subtitles",
    postedAt: day(12, 14),
  },
  {
    issueNumber: 598,
    title: text(c, "希望译文可以多停留一会儿", "Keep the translation on screen a little longer"),
    type: "suggestion",
    postedAt: day(12, 2),
  },
];

async function sent(c, { saved = true, answers } = {}) {
  const app = await posting(c, {
    feedback_send: () => ({ issueNumber: ISSUE, savedToHistory: saved }),
    ...answers,
  });
  await form(app).locator(".feedback-receipt").waitFor();
  return app;
}

async function openHistory(app) {
  await app.page.locator(".feedback-history-button").click();
  await app.page.locator("#feedback-history:popover-open").waitFor();
}

async function historyList(app) {
  await openHistory(app);
  await app.page.locator("#feedback-history li").first().waitFor();
  return app.picture();
}

const openMaterials = async (app, id) => {
  await form(app).locator(".feedback-suggestions > summary").click();
  await show(
    form(app)
      .locator(".feedback-material")
      .filter({ hasText: app.say(id) }),
  );
};

export const screens = {
  // While watching
  watching: async (c) => onFilm(c, await watching(c)),
  "line-missing": async (c) => {
    const app = await watching(c);
    await lineMissing(app, c, "not_ready");
    await app.emit("engine-recovery", { sessionId: SESSION.sessionId, state: "engine_recovering" });
    await islandShows(app, "recovering");
    return onFilm(c, app, NEXT_LINE);
  },
  "engine-stopped": async (c) => onFilm(c, await engineStopped(c), NEXT_LINE),
  "exit-failed": async (c) => {
    const app = await engineStopped(c, {
      exit_translation: fail("Capture is still stopping. Please retry Stop."),
    });
    await app.page.locator("#island-home").click();
    await app.page.locator("#island-exit-error:not([hidden])").waitFor();
    return onFilm(c, app, NEXT_LINE);
  },
  "nothing-read": async (c) => {
    const app = await session(c);
    await islandShows(app, "waiting");
    await app.page.locator("#capture-frames.faded").waitFor();
    return onFilm(c, app);
  },
  "fix-language": async (c) => {
    const app = await session(c);
    await islandShows(app, "waiting");
    await app.page.locator("#island-pair .language-source").click();
    await app.page.getByRole("listbox").waitFor();
    return onFilm(c, app);
  },
  slow: async (c) => {
    const app = await session(c);
    for (const captureId of [1, 2])
      await translated(app, c, {
        captureId,
        updateId: captureId,
        totalMs: 7400,
        slow: true,
        acceleration: "cpu",
      });
    await islandShows(app, "slow");
    return onFilm(c, app);
  },
  "capture-compat": async (c) => {
    const app = await running(c);
    await app.listens("capture-status");
    await app.emit("capture-status", {
      sessionId: 1,
      usingFallback: true,
      isError: false,
      message: "Using GDI fallback - video content may not capture correctly",
    });
    await app.page.locator(".support-line").waitFor();
    return app.picture();
  },
  "capture-failed": (c) => interrupted(c, captureStatus("CAPTURE_FAILED", CAPTURE_ERROR)),
  "capture-toast": runningError("capture-status", captureStatus("CAPTURE_FAILED", CAPTURE_ERROR)),
  "reader-fallback": async (c) => {
    const app = await running(c, {
      settings: { sourceLanguage: "ko" },
      reader: { reader: "windows:ko-KR", reason: "packCorrupt" },
      answers: {
        get_subtitle_languages: () => withPack(c, "ko"),
        get_ocr_languages: () => ["en-US", "ko-KR"],
      },
    });
    await app.page.locator(".support-line").waitFor();
    return app.picture();
  },
  "reader-stopped": (c) =>
    interrupted(
      c,
      captureStatus(
        "OCR_FAILED",
        "Text recognition is not responding. Return to Home and restart translation.",
      ),
    ),
  "display-changed": runningError(
    "display-invalidated",
    "The display changed. Select the subtitle area again.",
  ),
  "session-ended": runningError("translation-interrupted", { sessionId: 1 }),

  // Check and repair
  "repair-running": async (c) => {
    const app = await repair(c, () => PENDING);
    await app.listens("repair-progress");
    for (const line of ["Repair: runtime", "Repair: model 45%"])
      await app.emit("repair-progress", line);
    return app.picture();
  },
  "repair-fine": async (c) => repairResult(await repair(c, HEALTHY)),
  "repair-fixed": async (c) =>
    repairResult(await repair(c, { ...HEALTHY, translation: { state: "restored" } })),
  "repair-accel": async (c) => {
    const app = await repair(c, HEALTHY, {
      answers: {
        automatic_profile: () => ({
          offer: false,
          canDownload: true,
          canCalibrate: true,
          downloadBytes: NPU_BYTES,
          selected: null,
        }),
      },
    });
    await app.page.locator(".repair-outcome button").waitFor();
    return app.picture();
  },
  "repair-download": async (c) => repairResult(await repair(c, NEEDS_FILES)),
  "repair-downloading": async (c) => {
    const app = await downloading(PENDING)(c);
    await app.listens("repair-progress");
    for (const line of [
      "Repair: runtime",
      "Repair: restore",
      "Downloading Tencent HY-MT (about 1.1 GB)...",
      "Model: 42% (ETA: 168s) [bytes:475893815]",
    ])
      await app.emit("repair-progress", line);
    return app.picture();
  },
  "repair-download-failed": async (c) => {
    const app = await downloading(
      engineFails(
        "ENGINE_DOWNLOAD_REQUEST: Model from www.modelscope.cn: connection failed; ENGINE_DOWNLOAD_REQUEST: Model from huggingface.co: connection failed",
      ),
    )(c);
    await app.sees("Retry download");
    return app.picture();
  },
  "repair-language": async (c) => repairResult(await needsWindowsLanguage(c)),
  "repair-language-failed": async (c) => {
    const app = await needsWindowsLanguage(c);
    await app.page
      .locator("meowcal-repair")
      .getByRole("button", { name: app.say("Install recognition language") })
      .click();
    await app.page.locator("meowcal-repair [role=alert]").waitFor();
    return app.picture();
  },
  "repair-problem": async (c) => repairResult(await repair(c, engineFails(ENGINE_CLOSED))),
  "repair-details": async (c) => openDetails(await repair(c, engineFails(ENGINE_CLOSED))),
  "repair-busy": async (c) =>
    openDetails(
      await repair(
        c,
        engineFails("CORE_ASSETS_BUSY: another Core process is using the installation"),
      ),
    ),
  "repair-no-core": async (c) => {
    const app = await repair(c, () => PENDING, { answers: NO_CORE });
    await app.listens("repair-progress");
    await app.emit("repair-progress", "Repair: program 62%");
    await app.sees("62%");
    return app.picture();
  },
  "repair-protected": async (c) => {
    const app = await repair(c, fail("CORE_PROGRAM_READ_ONLY: Access is denied. (os error 5)"), {
      answers: NO_CORE,
    });
    await app.sees("Download Meowcal Sub");
    return app.picture();
  },

  // Trying again
  "home-again": async (c) => (await atHome(c)).picture(),
  "settings-engine": async (c) => {
    const app = await atSettings(c, "Engine", {
      answers: { get_recognition_packs: () => packList(c) },
    });
    await app.sees("Check & Repair");
    await app.page.locator("meowcal-recognition-packs .list-row").nth(1).waitFor();
    return app.picture();
  },
  "home-needs-repair": async (c) =>
    (
      await atHome(c, {
        answers: { get_engine_status: () => NO_ENGINE, refresh_engine_status: () => NO_ENGINE },
      })
    ).picture(),
  "home-no-core": async (c) => (await atHome(c, { answers: NO_CORE })).picture(),
  "settings-unreadable": async (c) =>
    errorToast(
      await atHome(c, {
        answers: { get_settings: fail("Application startup timed out while loading settings") },
      }),
    ),
  "settings-unsaved": async (c) => {
    const app = await atSettings(c, "Translation", {
      answers: {
        save_settings: fail(
          "SETTINGS_NOT_SAVED: config.json became readable again, so this session's fallback copy was not written over it",
        ),
      },
    });
    const changed = app.page.getByRole("switch", { name: app.say("Translate any text") });
    await changed.click();
    await changed.evaluate((el) => el.scrollIntoView({ block: "center" }));
    await app.page.locator(".toast.warning").waitFor();
    return app.picture();
  },
  "setup-failed": async (c) => {
    const error =
      "CORE_ENGINE_FILE_IN_USE: ENGINE_FILE_IN_USE: The process cannot access the file because it is being used by another process. (os error 32)";
    const app = await c.open({
      url: "wizard.html",
      size: WINDOW,
      settings: chosen(c),
      answers: { wizard_install_engine: fail(error) },
    });
    await app.page.evaluate(() =>
      Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => {} } }),
    );
    await app.press("Continue");
    await app.sees("Choose your languages");
    await app.press("Continue");
    await app.page.locator(".model-consent input").check();
    await app.press("Install");
    await app.press("Copy details");
    await app.sees("Copied");
    return app.picture();
  },
  "start-failed": (c) => islandFails(c, `CORE_ENGINE_START_FAILED: ${ENGINE_CLOSED}`),
  "start-damaged": (c) => islandFails(c, UNVERIFIED),
  "start-reader": (c) => islandFails(c, "initFailed"),
  "start-pack": async (c) =>
    (
      await startFails(c, "", {
        settings: { sourceLanguage: "ru" },
        answers: {
          get_subtitle_languages: () => withPack(c, "ru"),
          make_engine_ready: () => ({ phase: "ready", serviceRunning: true }),
          start_translation: fail("packCorrupt"),
        },
      })
    ).picture(),
  "home-start-error": async (c) =>
    (await startFails(c, `CORE_ENGINE_START_FAILED: ${ENGINE_CLOSED}`)).picture(),
  "home-after": async (c) => {
    const app = await startFails(c, `CORE_ENGINE_START_FAILED: ${ENGINE_CLOSED}`);
    await app.emit("translation-exited", { returnHome: true });
    await app.page
      .locator(".toast.error")
      .getByRole("button", { name: app.say("Check & Repair") })
      .waitFor();
    return app.picture();
  },
  "settings-about": async (c) => {
    const app = await atSettings(c, "About");
    await show(app.page.locator(".about-list"));
    return app.picture();
  },

  // Write feedback
  "feedback-open": async (c) => (await feedback(c)).picture(),
  "feedback-error": async (c) => {
    const app = await startFails(c, `CORE_ENGINE_START_FAILED: ${ENGINE_CLOSED}`);
    await app.press("Report error");
    return (await formReady(app)).picture();
  },
  "feedback-narrow": async (c) => {
    const app = await writeReport(c, { size: { width: 560, height: 430 } });
    await app.press("Preview");
    return app.picture();
  },
  "feedback-history": async (c) =>
    historyList(await feedback(c, { answers: { feedback_history_list: () => history(c) } })),
  "history-failed": async (c) => {
    const app = await feedback(c, {
      answers: { feedback_history_list: fail("FEEDBACK_HISTORY_UNAVAILABLE") },
    });
    await openHistory(app);
    await app.page.locator("#feedback-history [role=alert]").waitFor();
    return app.picture();
  },
  "feedback-written": async (c) => (await writeReport(c)).picture(),
  "feedback-format": async (c) => {
    const app = await writeReport(c);
    const body = form(app).locator("textarea");
    const word = text(c, "翻译引擎停了", "The engine stopped");
    await body.evaluate((input, part) => {
      const start = input.value.indexOf(part);
      input.focus();
      input.setSelectionRange(start, start + part.length);
    }, word);
    await body.press("Control+b");
    await form(app).locator(".feedback-markdown strong").waitFor();
    await show(form(app).locator(".feedback-editor"));
    return app.picture();
  },
  "feedback-screenshot": async (c) => {
    const app = await writeReport(c);
    const shot = await sharp(await film(c.browser, ""))
      .resize({ width: 960 })
      .jpeg()
      .toBuffer();
    await form(app)
      .locator("textarea")
      .evaluate((input, data) => {
        const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
        const transfer = new DataTransfer();
        transfer.items.add(new File([bytes], "image.jpg", { type: "image/jpeg" }));
        input.value += "\n\n";
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.setSelectionRange(input.value.length, input.value.length);
        input.dispatchEvent(
          new ClipboardEvent("paste", {
            bubbles: true,
            cancelable: true,
            clipboardData: transfer,
          }),
        );
      }, shot.toString("base64"));
    const picture = form(app).locator(".feedback-inline-image img");
    await picture.waitFor();
    await picture.evaluate((image) => image.decode());
    await show(form(app).locator(".feedback-editor"));
    await show(picture);
    return app.picture();
  },
  "feedback-invalid": async (c) => {
    const app = await feedback(c);
    await form(app).locator("select").first().selectOption("error");
    await app.press("Post to GitHub");
    await form(app).locator(".feedback-title:focus").waitFor();
    // The browser fades its own bubble in, and the page cannot see it.
    await app.page.waitForTimeout(600);
    return app.picture();
  },
  "feedback-materials": async (c) => {
    const app = await writeReport(c);
    await openMaterials(app, "Runtime diagnostics");
    await form(app)
      .locator(".feedback-material")
      .filter({ hasText: app.say("Runtime diagnostics") })
      .evaluate((element) => element.scrollIntoView({ block: "start" }));
    return app.picture();
  },
  "materials-verbose": async (c) => {
    const crop = await sharp(await film(c.browser))
      .extract({
        left: REGION.x * DESKTOP_SCALE,
        top: REGION.y * DESKTOP_SCALE,
        width: REGION.width * DESKTOP_SCALE,
        height: REGION.height * DESKTOP_SCALE,
      })
      .png()
      .toBuffer();
    const extra = [
      written(
        "translation",
        "Source and translation",
        `${LINE.original}\n${LINE[chosen(c).targetLanguage]}`,
      ),
      written("ocr", "Recognized text", LINE.original),
      {
        id: "screenshot",
        kind: "screenshot",
        label: "Capture region",
        imageDataUrl: `data:image/png;base64,${crop.toString("base64")}`,
      },
    ];
    const app = await writeReport(
      c,
      {
        settings: { logging: { level: "verbose" } },
        answers: { feedback_preview: () => preview(c, extra) },
      },
      "ocr",
      MISREAD,
    );
    await openMaterials(app, "Capture region");
    await form(app)
      .locator(".feedback-suggestions")
      .evaluate((element) => element.scrollIntoView({ block: "start" }));
    return app.picture();
  },
  "settings-logs": async (c) => {
    const app = await atSettings(c, "Logs");
    await app.page.locator("select.compact").selectOption("verbose");
    return app.picture();
  },
  "file-added": async (c) => {
    const app = await writeReport(c);
    await attach(app, NOTES);
    await show(fileRow(app, NOTES.name));
    return app.picture();
  },
  "file-public": async (c) => {
    const app = await writeReport(c);
    await attachPublic(app);
    await show(fileRow(app, NOTES.name));
    await show(form(app).locator(".feedback-preview li").filter({ hasText: NOTES.name }));
    return app.picture();
  },
  "file-too-large": async (c) => {
    const app = await writeReport(c);
    await drop(app, [{ name: "screen-recording.mp4", size: 17 * 1024 * 1024 }]);
    await show(form(app).locator(".feedback-attachments"));
    return alertShown(app);
  },
  "file-too-many": async (c) => {
    const app = await writeReport(c);
    for (let index = 1; index <= 9; index += 1) {
      const name = `notes-${index}.txt`;
      await attach(app, { name, size: 900 + index });
      await makePublic(app, name);
      if (index < 9)
        await fileRow(app, name).getByText(app.say("Public (anyone can download)")).waitFor();
    }
    await show(fileRow(app, "notes-9.txt"));
    return alertShown(app);
  },
  "file-bad-image": async (c) => {
    const app = await writeReport(c);
    const name = "photo.png";
    await attach(app, {
      name,
      content: "This file was cut off while it was copied.",
      type: "image/png",
    });
    await makePublic(app, name);
    await show(fileRow(app, name));
    return alertShown(app);
  },
  "feedback-confirm": async (c) => (await confirming(c)).picture(),
  "feedback-posting": async (c) => {
    const app = await posting(c, { feedback_send: () => PENDING });
    await app.sees("Posting…");
    return app.picture();
  },
  "send-unconfirmed": postFails({ code: "FEEDBACK_PENDING", retryAfter: NO_RETRY }),
  "send-limited": postFails("FEEDBACK_RATE_LIMITED"),
  "send-expired": postFails("FEEDBACK_DRAFT_EXPIRED", attachPublic),
  "background-post": async (c) => {
    const app = await posting(c, {
      feedback_send: () => PENDING,
      feedback_history_list: () => history(c),
    });
    await app.press("Post in background");
    await form(app).waitFor({ state: "hidden" });
    await app.page.locator(".feedback-entry").click();
    await formReady(app);
    return historyList(app);
  },
  "background-resumed": async (c) => {
    const app = await atHome(c, {
      answers: {
        feedback_pending: () => [{ requestId: "report", title: text(c, ...REPORT.title) }],
        feedback_resume: fail("FEEDBACK_OFFLINE"),
      },
    });
    await app.page.locator(".toast").waitFor();
    return app.picture();
  },
  "background-failed": inBackground(fail({ code: "FEEDBACK_OFFLINE", retryAfter: NO_RETRY })),

  // After sending
  sent: async (c) => (await sent(c)).picture(),
  "background-sent": inBackground(() => ({ issueNumber: ISSUE, savedToHistory: true })),
  "history-saved": async (c) =>
    historyList(
      await sent(c, {
        answers: {
          feedback_history_list: () => [
            {
              issueNumber: ISSUE,
              title: text(c, ...REPORT.title),
              type: "error",
              postedAt: day(12, 20),
            },
            ...history(c),
          ],
        },
      }),
    ),
  "history-not-saved": async (c) => (await sent(c, { saved: false })).picture(),
  "link-failed": async (c) => {
    const app = await sent(c, { answers: { "plugin:opener|open_url": fail("no browser") } });
    await form(app)
      .locator(".feedback-receipt")
      .getByRole("button", { name: app.say("Open"), exact: true })
      .click();
    return alertShown(app);
  },
};
