import { afterEach, expect, it, vi } from "vitest";
import { cancelPreparation, listenOverlaySession } from "../../src/scripts/overlay-session";

afterEach(() => vi.restoreAllMocks());

it("logs a rejected Cancel without an unhandled promise rejection", async () => {
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
  const error = new Error("Window unavailable");
  await cancelPreparation("one", vi.fn().mockRejectedValue(error));
  expect(warning).toHaveBeenCalledWith("Could not cancel translation preparation", error);
});

it("paints only the latest accepted line after restoring the session", async () => {
  const listeners = new Map();
  const events = { listen: async (name, listener) => listeners.set(name, listener) };
  const visibility = vi.fn().mockResolvedValue(undefined),
    paint = vi.fn(),
    restore = vi.fn();
  await listenOverlaySession(events, visibility, paint, restore, vi.fn());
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
  expect(paint).toHaveBeenCalledExactlyOnceWith(unchanged);
  expect(restore.mock.invocationCallOrder[0]).toBeLessThan(paint.mock.invocationCallOrder[0]);
  send("overlay-visibility", false);
  expect(visibility).toHaveBeenCalledExactlyOnceWith(false);
});

it("replays the latest buffered line of every area, in the order they were sent", async () => {
  const listeners = new Map(),
    paint = vi.fn();
  await listenOverlaySession(
    { listen: async (n, cb) => listeners.set(n, cb) },
    async () => {},
    paint,
    vi.fn(),
    vi.fn(),
  );
  const line = (areaId, updateId, sessionId = 4) => ({
    sessionId,
    captureId: updateId,
    updateId,
    areaId,
    displayState: "translated",
  });
  for (const update of [line(2, 9, 3), line(2, 13), line(1, 11), line(1, 12), line(3, 8, 3)])
    listeners.get("translation-update")({ payload: update });
  listeners.get("overlay-restored")({ payload: {} });
  expect(paint.mock.calls.map(([sent]) => sent)).toEqual([line(1, 12), line(2, 13)]);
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
    vi.fn(),
  );
  listeners.get("translation-update")({ payload: { sessionId: 1, captureId: 2 } });
  listeners.get("overlay-visibility")({ payload: false });
  listeners.get("overlay-restored")({ payload: {} });
  expect(paint).not.toHaveBeenCalled();
  expect(restore).not.toHaveBeenCalled();
  listeners.get("translation-update")({ payload: { sessionId: 2, captureId: 1 } });
  expect(paint).toHaveBeenCalledExactlyOnceWith({ sessionId: 2, captureId: 1 });
});

it("applies recovery after restoring the session and buffered lines, then accepts live changes", async () => {
  const listeners = new Map();
  const restore = vi.fn(),
    paint = vi.fn(),
    recovery = vi.fn();
  await listenOverlaySession(
    { listen: async (name, listener) => listeners.set(name, listener) },
    async () => {},
    paint,
    restore,
    recovery,
  );
  const send = (name, payload) => listeners.get(name)({ payload });
  send("engine-recovery", { sessionId: 8, state: "engine_recovery_failed" });
  send("translation-update", { sessionId: 9, captureId: 1, displayState: "translated" });
  send("overlay-restored", {
    event: "overlay-session-started",
    payload: { sessionId: 9, recovery: "engine_recovering" },
  });
  expect(recovery).toHaveBeenCalledExactlyOnceWith({ sessionId: 9, state: "engine_recovering" });
  expect(restore).toHaveBeenCalledBefore(paint);
  expect(paint).toHaveBeenCalledBefore(recovery);
  send("engine-recovery", { sessionId: 9, state: "ready" });
  expect(recovery).toHaveBeenLastCalledWith({ sessionId: 9, state: "ready" });
});
