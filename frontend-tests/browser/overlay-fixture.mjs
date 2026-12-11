import { subtitleCatalog } from "../subtitle-catalog.ts";
import { expect, test as base } from "@playwright/test";

export const test = base.extend({
  page: async ({ page }, use) => {
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript(() => {
      window.overlayErrors = [];
      window.addEventListener("error", (event) => window.overlayErrors.push(event.message));
    });
    await use(page);
    expect(errors).toEqual([]);
    expect(await page.evaluate(() => window.overlayErrors)).toEqual([]);
  },
});

// Native IPC is the test boundary. These checks exercise the real overlay DOM,
// styling and click-through decisions, but do not establish Windows window behaviour.
export async function openOverlay(
  page,
  region = { x: 100, y: 180, width: 350, height: 100 },
  uiLanguage = "en",
  captureExcluded = true,
  startSession = true,
) {
  await page.addInitScript(
    ({ captureRegion, uiLanguage, captureExcluded, catalog }) => {
      const listeners = new Map();
      const monitor = {
        deviceId: "test",
        bounds: { x: 0, y: 0, width: innerWidth, height: innerHeight },
        scaleFactor: devicePixelRatio,
      };
      window.overlayTest = {
        region: captureRegion,
        calls: [],
        events: [],
        sessionId: 0,
        start(sessionId = this.sessionId + 1, requestId, ocrEngine = "ppOcrV6") {
          this.emit("overlay-session-started", {
            sessionId,
            requestId,
            ocrEngine,
            sourceLanguage: "ja-JP",
            targetLanguage: "zh-CN",
          });
        },
        line(captureId = 1, totalMs = 800, acceleration) {
          this.emit("translation-update", {
            sessionId: this.sessionId,
            captureId,
            displayState: "translated",
            translated: "A subtitle",
            timestamp: Date.now(),
            totalMs,
            acceleration,
          });
        },
        exitFailure: null,
        pendingExit: null,
        cursor: { x: captureRegion.x * devicePixelRatio, y: captureRegion.y * devicePixelRatio },
        emit(name, payload) {
          if (name === "overlay-session-started") {
            this.sessionId = payload.sessionId;
            this.ocrEngine = payload.ocrEngine;
          }
          for (const listener of listeners.get(name) ?? []) listener({ payload });
        },
      };
      window.__TAURI__ = {
        core: {
          async invoke(command, args) {
            window.overlayTest.calls.push({ command, args });
            if (command === "get_capture_region") return window.overlayTest.region;
            if (command === "get_subtitle_plate")
              return {
                monitor,
                captureExcluded,
                preferences: JSON.parse(localStorage.getItem("subtitlePlate") || "null"),
              };
            if (command === "change_translation_languages") {
              if (window.nativeLanguageChange) await window.nativeLanguageChange(args);
              if (args.sessionId !== window.overlayTest.sessionId)
                throw new Error("SESSION_CHANGED");
              const session = {
                ...args,
                ocrEngine: window.overlayTest.ocrEngine,
                sessionId: ++window.overlayTest.sessionId,
              };
              window.overlayTest.emit("session-languages-changed", session);
              return session;
            }
            if (command === "get_subtitle_languages") return catalog;
            if (command === "get_ocr_languages") return ["ja-JP", "zh-Hans", "en-US"];
            if (command === "get_settings")
              return {
                overlay: {
                  subtitlePlate: JSON.parse(localStorage.getItem("subtitlePlate") || "null"),
                },
                uiLanguage,
                translation: { ocr: { engine: "ppOcrV6" } },
                lastCaptureMonitor: { ...monitor, deviceId: "saved-on-another-screen" },
              };
            if (command === "save_settings" && args.overlayEdit?.kind === "plate") {
              localStorage.setItem("subtitlePlate", JSON.stringify(args.overlayEdit.preferences));
            }
            if (command === "set_capture_region") window.overlayTest.region = args;
            if (command === "dismiss_preparation_failure")
              window.overlayTest.emit("overlay-visibility", false);
            if (command === "cancel_translation_preparation") return window.nativeCancel?.(args);
            if (command === "exit_translation") {
              if (window.overlayTest.exitFailure) throw new Error(window.overlayTest.exitFailure);
              await new Promise((resolve) => (window.overlayTest.pendingExit = resolve));
            }
          },
        },
        event: {
          async listen(name, callback) {
            if (!listeners.has(name)) listeners.set(name, []);
            listeners.get(name).push(callback);
            return () => {};
          },
          async emit(name, payload) {
            window.overlayTest.events.push({ name, payload });
            if (name === "overlay-ready") {
              const replay = JSON.parse(sessionStorage.getItem("overlayReplay") || "null");
              if (replay?.earlyLine)
                window.overlayTest.emit("translation-update", replay.earlyLine);
              if (replay) window.overlayTest.emit("overlay-restored", replay.snapshot);
            }
          },
        },
        webview: { getCurrentWebview: () => ({ setBackgroundColor: async () => {} }) },
        window: {
          getCurrentWindow: () => ({
            scaleFactor: async () => devicePixelRatio,
            innerPosition: async () => ({ x: 0, y: 0 }),
          }),
          cursorPosition: async () => window.overlayTest.cursor,
        },
      };
    },
    { captureRegion: region, uiLanguage, captureExcluded, catalog: subtitleCatalog },
  );
  await page.goto("/overlay.html");
  await expect.poll(() => page.locator("#capture-frame").getAttribute("style")).toContain("width");
  await page.evaluate(() => window.overlayTest.emit("overlay-visibility", true));
  if (startSession) await page.evaluate(() => window.overlayTest.start());
  await page.locator("#capture-frame").hover({ position: { x: 20, y: 10 } });
}

// Moves the OS cursor the click-through poll reads to a CSS-pixel point.
export async function moveCursor(page, { x, y }) {
  await page.evaluate(
    ({ x, y }) =>
      (window.overlayTest.cursor = { x: x * devicePixelRatio, y: y * devicePixelRatio }),
    { x, y },
  );
}

// The latest click-through state the overlay asked the native window for.
export function clickThrough(page) {
  return page.evaluate(
    () =>
      window.overlayTest.calls.filter((c) => c.command === "set_overlay_click_through").at(-1)?.args
        .ignore,
  );
}
