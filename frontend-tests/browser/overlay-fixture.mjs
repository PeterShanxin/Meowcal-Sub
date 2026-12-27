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

// `region` may be one rectangle or a list of them, one subtitle area each.
// Native IPC is the test boundary. These checks exercise the real overlay DOM,
// styling and click-through decisions, but do not establish Windows window behaviour.
export async function openOverlay(
  page,
  region = { x: 100, y: 180, width: 350, height: 100 },
  uiLanguage = "en",
  captureExcluded = true,
  startSession = true,
  identifier = "com.meowcal.sub.dev",
) {
  await page.addInitScript(
    ({ captureRegion, uiLanguage, captureExcluded, catalog, identifier }) => {
      const listeners = new Map();
      const monitor = {
        deviceId: "test",
        bounds: { x: 0, y: 0, width: innerWidth, height: innerHeight },
        scaleFactor: devicePixelRatio,
      };
      window.overlayTest = {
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
        line(captureId = 1, totalMs = 800, acceleration, areaId = 1, translated = "A subtitle") {
          this.emit("translation-update", {
            sessionId: this.sessionId,
            captureId,
            areaId,
            displayState: "translated",
            translated,
            timestamp: Date.now(),
            totalMs,
            acceleration,
          });
        },
        // The backend's subtitle areas. Edits are applied the simple way and
        // answered with the new snapshot, as the real command does.
        snapshot: {
          revision: 1,
          autoFind: false,
          areas: [captureRegion].flat().map((region, index) => ({
            id: index + 1,
            ...region,
            origin: "drawn",
            plate: index + 1,
          })),
          // A pin outlives the page, as it does in the backend's session.
          pins: JSON.parse(localStorage.getItem("overlayPins") || "[]"),
        },
        nextId: [captureRegion].flat().length + 1,
        areaEdits() {
          return this.calls
            .filter((c) => c.command === "edit_capture_areas")
            .map((c) => c.args.edit);
        },
        publish(change) {
          const next = structuredClone(this.snapshot);
          change(next);
          next.revision = this.snapshot.revision + 1;
          this.snapshot = next;
          this.emit("capture-areas-changed", structuredClone(next));
          return structuredClone(next);
        },
        // Replace the areas, the way the backend does when it finds or loses one.
        setAreas(areas, pins = []) {
          return this.publish((next) => {
            next.areas = areas.map((area) => ({ origin: "drawn", plate: area.id, ...area }));
            next.pins = pins;
          });
        },
        // Move an area on the backend, as a drag in another window would.
        moveArea(id, region) {
          return this.publish((next) =>
            Object.assign(
              next.areas.find((a) => a.id === id),
              region,
            ),
          );
        },
        edit(edit) {
          const next = structuredClone(this.snapshot);
          if (edit.kind === "add")
            next.areas.push({
              id: this.nextId,
              ...edit.region,
              origin: "drawn",
              plate: this.nextId++,
            });
          if (edit.kind === "redraw") {
            const area = next.areas.find((a) => a.id === edit.id);
            Object.assign(area, edit.region);
            if (next.areas.some((a) => a !== area && a.plate === area.plate))
              area.plate = this.nextId++;
            else next.pins = next.pins.filter((pin) => pin.plate !== area.plate);
          }
          if (edit.kind === "adjust")
            Object.assign(
              next.areas.find((a) => a.id === edit.id),
              edit.region,
            );
          if (edit.kind === "remove") next.areas = next.areas.filter((a) => a.id !== edit.id);
          if (edit.kind === "merge") {
            for (const a of next.areas) if (a.plate === edit.from) a.plate = edit.into;
            next.pins = next.pins.filter((p) => p.plate !== edit.from);
          }
          if (edit.kind === "split") {
            const own = next.areas.filter((a) => a.plate === edit.plate).slice(1);
            for (const a of own) a.plate = a.id;
          }
          if (edit.kind === "pin" || edit.kind === "unpin")
            next.pins = next.pins.filter((p) => p.plate !== edit.plate);
          if (edit.kind === "pin") next.pins.push({ plate: edit.plate, x: edit.x, y: edit.y });
          if (edit.kind === "autoFind") next.autoFind = edit.on;
          next.revision = this.snapshot.revision + 1;
          this.snapshot = next;
          localStorage.setItem("overlayPins", JSON.stringify(next.pins));
          return structuredClone(next);
        },
        exitFailure: null,
        pendingExit: null,
        cursor: {
          x: [captureRegion].flat()[0].x * devicePixelRatio,
          y: [captureRegion].flat()[0].y * devicePixelRatio,
        },
        emit(name, payload) {
          if (name === "overlay-session-started") {
            this.sessionId = payload.sessionId;
            this.ocrEngine = payload.ocrEngine;
          }
          for (const listener of listeners.get(name) ?? []) listener({ payload });
        },
      };
      window.__TAURI__ = {
        app: { getIdentifier: async () => identifier },
        core: {
          async invoke(command, args) {
            window.overlayTest.calls.push({ command, args });
            if (command === "set_display_notice") {
              if (!args.visible) return window.hideNotice?.();
              return window.noticeMonitor ? window.noticeMonitor() : monitor;
            }
            if (command === "get_capture_areas")
              return structuredClone(window.overlayTest.snapshot);
            if (command === "edit_capture_areas") return window.overlayTest.edit(args.edit);
            if (command === "set_overlay_surfaces") return;
            if (command === "get_subtitle_plate") return { monitor, captureExcluded };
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
                overlay: {},
                uiLanguage,
                translation: { ocr: { engine: "ppOcrV6" } },
                lastCaptureMonitor: { ...monitor, deviceId: "saved-on-another-screen" },
              };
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
    { captureRegion: region, uiLanguage, captureExcluded, catalog: subtitleCatalog, identifier },
  );
  await page.goto("/overlay.html");
  await expect(page.locator(".capture-frame").first()).toHaveAttribute("style", /width/);
  await page.evaluate(() => window.overlayTest.emit("overlay-visibility", true));
  if (startSession) await page.evaluate(() => window.overlayTest.start());
  // Only the main area's frame shows until the island's areas button is used.
  await page.locator(".capture-frame[data-main]").hover({ position: { x: 20, y: 10 } });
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
