import { afterEach, expect, it, vi } from "vitest";
import { cancelPreparation, listenOverlaySession } from "../../src/scripts/overlay-session";

afterEach(() => vi.restoreAllMocks());

it.each([true, false])(
  "Cancel invokes Rust directly, including when Start already won",
  async (won) => {
    const invoke = vi.fn().mockResolvedValue(won);
    await cancelPreparation("displayed-request", invoke);
    expect(invoke).toHaveBeenCalledExactlyOnceWith("cancel_translation_preparation", {
      requestId: "displayed-request",
    });
  },
);

it("logs a rejected Cancel without an unhandled promise rejection", async () => {
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  const error = new Error("Window unavailable");
  await cancelPreparation("one", vi.fn().mockRejectedValue(error));
  expect(warning).toHaveBeenCalledWith("Could not cancel translation preparation", error);
});

it("restores a fresh page and replays the current session in order, including unchanged cues", async () => {
  const listeners = new Map();
  const events = { listen: async (name, listener) => listeners.set(name, listener) };
  const visibility = vi.fn().mockResolvedValue(undefined),
    paint = vi.fn(),
    restore = vi.fn();
  await listenOverlaySession(events, visibility, paint, restore);
  const send = (name, payload) => listeners.get(name)({ payload });
  const latest = { sessionId: 3, captureId: 9, displayState: "translated" };
  send("translation-update", { sessionId: 1, captureId: 2 });
  send("translation-update", latest);
  const unchanged = { sessionId: 3, captureId: 10, displayState: "warming" };
  send("translation-update", unchanged);
  send("translation-update", { sessionId: 2, captureId: 11 });
  const snapshot = { event: "overlay-session-started", payload: { sessionId: 3 } };
  send("overlay-restored", snapshot);
  send("overlay-restored", snapshot);
  expect(restore).toHaveBeenCalledExactlyOnceWith(snapshot);
  expect(paint.mock.calls).toEqual([[latest], [unchanged]]);
  send("overlay-visibility", false);
  expect(visibility).toHaveBeenCalledExactlyOnceWith(false);
});

it("a live visibility change discards buffered lines and overrides replay", async () => {
  const listeners = new Map(),
    paint = vi.fn(),
    restore = vi.fn();
  await listenOverlaySession(
    { listen: async (n, cb) => listeners.set(n, cb) },
    async () => {},
    paint,
    restore,
  );
  listeners.get("translation-update")({ payload: { sessionId: 1, captureId: 2 } });
  listeners.get("overlay-visibility")({ payload: false });
  listeners.get("overlay-restored")({ payload: {} });
  expect(paint).not.toHaveBeenCalled();
  expect(restore).not.toHaveBeenCalled();
  listeners.get("translation-update")({ payload: { sessionId: 2, captureId: 1 } });
  expect(paint).toHaveBeenCalledExactlyOnceWith({ sessionId: 2, captureId: 1 });
});

it("keeps five startup latency samples and coalesces repeated status while waiting for replay", async () => {
  const listeners = new Map(),
    paint = vi.fn();
  await listenOverlaySession(
    { listen: async (n, cb) => listeners.set(n, cb) },
    async () => {},
    paint,
    () => {},
  );
  const send = (captureId, displayState, warnings = []) =>
    listeners.get("translation-update")({
      payload: { sessionId: 1, captureId, displayState, warnings },
    });
  for (let i = 1; i <= 8; i++) send(i, "translated");
  send(9, "temporarilyUnavailable", ["local_engine: engine_recovery_failed"]);
  send(10, "temporarilyUnavailable");
  send(11, "temporarilyUnavailable");
  listeners.get("overlay-restored")({ payload: {} });
  expect(paint.mock.calls.map(([line]) => line.captureId)).toEqual([4, 5, 6, 7, 8, 9, 11]);
});
