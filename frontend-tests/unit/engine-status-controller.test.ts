import { afterEach, expect, it, vi } from "vitest";
import { EngineStatusController } from "../../src/ui/engine-status-controller";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

// Native status polling is non-blocking. Two reads on the same transport
// would report busy even on an otherwise idle engine.
function setup(browser = false) {
  vi.useFakeTimers();
  let release!: (status: { phase: string }) => void;
  const pending = new Promise<{ phase: string }>((resolve) => {
    release = resolve;
  });
  let reading = false;
  let next = "ready";
  const invoke = vi.fn(async (command: string) => {
    if (command === "get_engine_status") {
      reading = true;
      try {
        return await pending;
      } finally {
        reading = false;
      }
    }
    return { phase: reading && !browser ? "busy" : next };
  });
  vi.stubGlobal("window", {
    TauriBridge: { invoke, isBrowserMode: () => browser },
    setTimeout,
    clearTimeout,
  });
  const publish = vi.fn();
  const controller = new EngineStatusController(publish);
  const refresh = () => controller.read("refresh_engine_status", {});
  const initial = controller.read("get_engine_status", {});
  return {
    controller,
    initial,
    refresh,
    invoke,
    publish,
    release,
    change: (phase: string) => {
      next = phase;
    },
  };
}

it("lets Start check readiness after a pending native status read finishes", async () => {
  const { controller, release, invoke } = setup();
  const start = controller.ready();
  release({ phase: "ready" });
  await expect(start).resolves.toEqual({ phase: "ready" });
  expect(invoke).toHaveBeenLastCalledWith("refresh_engine_status");
  controller.dispose();
});

it("uses completion of an overlapping poll to recheck now without publishing its stale status", async () => {
  const { controller, initial, refresh, invoke, publish, release } = setup();
  await Promise.all([refresh(), refresh()]);
  expect(publish.mock.calls).toEqual([[{ engine: { phase: "busy" } }]]);
  release({ phase: "notRunning" });
  await initial;
  await vi.advanceTimersByTimeAsync(0);
  expect(publish.mock.calls).toEqual([
    [{ engine: { phase: "busy" } }],
    [{ engine: { phase: "ready" } }],
  ]);
  await vi.advanceTimersByTimeAsync(1500);
  expect(invoke).toHaveBeenCalledTimes(4);
  controller.dispose();
});

it("keeps the timed recheck if Core is still busy after the fresh poll", async () => {
  const { controller, initial, refresh, invoke, publish, release, change } = setup();
  await refresh();
  change("busy");
  release({ phase: "ready" });
  await initial;
  await vi.advanceTimersByTimeAsync(0);
  expect(invoke).toHaveBeenCalledTimes(3);
  expect(publish).toHaveBeenLastCalledWith({ engine: { phase: "busy" } });
  change("notRunning");
  await vi.advanceTimersByTimeAsync(999);
  expect(invoke).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(1);
  expect(publish).toHaveBeenLastCalledWith({ engine: { phase: "notRunning" } });
  controller.dispose();
});

it("does not advance a later retry if the first timer has already fired", async () => {
  const { controller, initial, refresh, invoke, publish, release } = setup();
  await refresh();
  await vi.advanceTimersByTimeAsync(1100);
  release({ phase: "ready" });
  await initial;
  await vi.advanceTimersByTimeAsync(899);
  expect(invoke).toHaveBeenCalledTimes(3);
  expect(publish).toHaveBeenLastCalledWith({ engine: { phase: "busy" } });
  await vi.advanceTimersByTimeAsync(1);
  expect(publish).toHaveBeenLastCalledWith({ engine: { phase: "ready" } });
  controller.dispose();
});

it("drops the pending recheck on disposal", async () => {
  const { controller, initial, refresh, invoke, publish, release } = setup();
  await refresh();
  controller.dispose();
  release({ phase: "notRunning" });
  await initial;
  await vi.advanceTimersByTimeAsync(1500);
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(publish).toHaveBeenCalledTimes(1);
});

it("keeps independent HTTP probes on the normal busy interval", async () => {
  const { controller, initial, refresh, invoke, publish, release, change } = setup(true);
  change("busy");
  await refresh();
  release({ phase: "notRunning" });
  await initial;
  change("ready");
  await vi.advanceTimersByTimeAsync(999);
  expect(invoke).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(publish).toHaveBeenLastCalledWith({ engine: { phase: "ready" } });
  controller.dispose();
});

it("waits for every overlapping native read before advancing the retry", async () => {
  const { controller, initial, refresh, invoke, publish, release } = setup();
  let finish!: (status: { phase: string }) => void;
  invoke.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const middle = refresh();
  await refresh();
  release({ phase: "notRunning" });
  await initial;
  await vi.advanceTimersByTimeAsync(0);
  expect(invoke).toHaveBeenCalledTimes(3);
  finish({ phase: "error" });
  await middle;
  await vi.advanceTimersByTimeAsync(0);
  expect(publish.mock.calls).toEqual([
    [{ engine: { phase: "busy" } }],
    [{ engine: { phase: "ready" } }],
  ]);
  expect(invoke).toHaveBeenCalledTimes(4);
  controller.dispose();
});

it("waits for an in-flight retry before checking readiness for Start", async () => {
  const { controller, initial, invoke, release } = setup();
  release({ phase: "busy" });
  await initial;
  let finish!: (status: { phase: string }) => void;
  invoke.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  await vi.advanceTimersByTimeAsync(1000);
  const start = controller.ready();
  const callsWhileBusy = invoke.mock.calls.length;
  finish({ phase: "ready" });
  await expect(start).resolves.toEqual({ phase: "ready" });
  expect(callsWhileBusy).toBe(2);
  expect(invoke).toHaveBeenCalledTimes(3);
  controller.dispose();
});

it("handles focus returning while a scheduled recheck holds the transport", async () => {
  const { controller, initial, refresh, invoke, publish, release, change } = setup();
  release({ phase: "notRunning" });
  await initial;
  change("busy");
  await refresh();
  let finish!: (status: { phase: string }) => void;
  invoke.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  await vi.advanceTimersByTimeAsync(1000);
  await refresh();
  change("ready");
  finish({ phase: "error" });
  await vi.advanceTimersByTimeAsync(0);
  expect(publish).toHaveBeenLastCalledWith({ engine: { phase: "ready" } });
  expect(invoke).toHaveBeenCalledTimes(5);
  controller.dispose();
});
