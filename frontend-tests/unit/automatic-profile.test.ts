import { afterEach, expect, it, vi } from "vitest";
import { AutomaticProfile } from "../../src/ui/automatic-profile";
import type { UiSnapshot } from "../../src/ui/contracts";
import { defaultSettings } from "../../src/ui/settings-defaults";
import { AppController } from "../../src/ui/app-controller";
import { operationReason } from "../../src/ui/home-state";

function fixture() {
  const offer = {
    offer: true,
    canDownload: true,
    canCalibrate: true,
    downloadBytes: 2_000_000,
    selected: null,
  };
  const measured = { ...offer, offer: false, canDownload: false, selected: "npu" };
  const invoke = vi.fn(
    async (cmd: string, { action }: { action?: string } = {}): Promise<unknown> => {
      if (cmd === "is_translation_running") return false;
      if (cmd === "wizard_test_translation") return { translatedText: "Hello", latencyMs: 312 };
      return action === "download" ? measured : offer;
    },
  );
  let event!: (payload: { payload: string }) => void;
  const listen = vi.fn(async (_name: string, fn: typeof event) => {
    event = fn;
    return () => {};
  });
  vi.stubGlobal("window", {
    TauriBridge: { isBrowserMode: () => false, invoke, event: { listen } },
  });
  let snapshot = {
    busy: "idle",
    running: false,
    settings: structuredClone(defaultSettings),
  } as UiSnapshot;
  const read = vi.fn(async () => ({ phase: "ready" }));
  const profile = new AutomaticProfile(
    {
      current: () => snapshot,
      publish: (patch) => {
        snapshot = { ...snapshot, ...patch };
      },
    },
    { read },
  );
  return {
    profile,
    invoke,
    read,
    offer,
    measured,
    state: () => snapshot,
    event: (payload: string) => event({ payload }),
  };
}
afterEach(() => vi.unstubAllGlobals());

it("shows the current download progress in Chinese after switching app language", async () => {
  const f = fixture();
  vi.stubGlobal("localStorage", { getItem: () => null });
  Object.assign(window, { setTimeout, clearTimeout });
  const home = new AppController(() => {});
  home.publish({ settingsRead: "ready", busy: "idle", screen: "settings" });
  await home.automatic.listen();
  let finish!: () => void;
  const pending = new Promise<void>((resolve) => (finish = resolve));
  f.invoke.mockImplementationOnce(async () => {
    await pending;
    return f.measured;
  });
  f.invoke.mockResolvedValueOnce(undefined);
  const download = home.automatic.run("download");
  try {
    f.event("Acceleration 1/2: 50%");
    expect(operationReason(home.current())).toBe("Acceleration file 1/2: 50%");
    await home.setUiLanguage("zh-CN");
    expect(operationReason(home.current())).toBe("加速组件文件 1/2：50%");
    f.event("Acceleration 2/2: 55% (ETA: 32s)");
    expect(operationReason(home.current())).toBe("加速组件文件 2/2：55% · 预计剩余 32 秒");
    await home.setUiLanguage("en");
    expect(operationReason(home.current())).toBe("Acceleration file 2/2: 55% · About 32 sec left");
    f.event("Acceleration download waiting for data.");
    expect(operationReason(home.current())).toBe("Waiting for download data…");
    await home.setUiLanguage("zh-CN");
    expect(operationReason(home.current())).toBe("正在等待下载数据…");
    f.event("Acceleration download reconnecting.");
    expect(operationReason(home.current())).toBe("正在重新连接…");
    await home.setUiLanguage("en");
    expect(operationReason(home.current())).toBe("Reconnecting…");
    f.event("Acceleration 2/2: 90%");
    expect(operationReason(home.current())).toBe("Acceleration file 2/2: 90%");
  } finally {
    finish();
    await download;
    home.dispose();
  }
});

it("holds prewarm for an outstanding offer and starts immediately after a single skip", async () => {
  const f = fixture();
  expect(await f.profile.mayPrewarm()).toBe(false);
  const ready = f.profile.beforeStart();
  await vi.waitFor(() => expect(f.state().accelerationOffer).toBe(2));
  f.profile.decide("skip");
  expect(await ready).toBe(true);
  expect(await f.profile.beforeStart()).toBe(true);
  expect(await f.profile.mayPrewarm()).toBe(true);
  expect(f.invoke.mock.calls.map((c) => c[1]?.action)).toEqual([null, "claim", "skip"]);
});
it("shows real progress and starts after an optional download fails", async () => {
  const f = fixture();
  await f.profile.listen();
  const ready = f.profile.beforeStart();
  await vi.waitFor(() => expect(f.state().accelerationOffer).toBe(2));
  f.invoke.mockImplementationOnce(async () => {
    f.event("Acceleration 1/2: 50%");
    expect(operationReason(f.state())).toBe("Acceleration file 1/2: 50%");
    throw Error("offline");
  });
  f.profile.decide("download");
  expect(await ready).toBe(true);
  expect(f.state().busy).toBe("idle");
  expect(f.state().notice).toBeNull();
  expect(f.state().automaticFailure).toBe("download");
});
it("never resumes a cancelled Start or offers acceleration in Compatibility", async () => {
  const f = fixture();
  const ready = f.profile.beforeStart();
  await vi.waitFor(() => expect(f.state().accelerationOffer).toBe(2));
  f.profile.cancel();
  expect(await ready).toBe(false);
  f.state().settings.translation.localEngine.cpuOnly = true;
  expect(await f.profile.refresh()).toBeNull();
  expect(await f.profile.beforeStart()).toBe(true);
  await f.profile.run("calibrate");
  expect(f.invoke).toHaveBeenCalledTimes(1);
});
it("hides controls on a legacy Core and refreshes the measured choice after manual download", async () => {
  const f = fixture();
  f.invoke.mockRejectedValueOnce(Error("unavailable"));
  expect(await f.profile.refresh()).toBeNull();
  await f.profile.run("download");
  expect(f.state().automatic).toMatchObject({ selected: "npu", latencyMs: 312 });
  expect(f.state().busy).toBe("idle");
  expect(f.state().notice).toBe("Acceleration downloaded and calibrated.");
});

it("refreshes both rows and discards the last timing when recalibration fails", async () => {
  const f = fixture();
  await f.profile.run("download");
  f.invoke.mockRejectedValueOnce(Error("stopped")).mockResolvedValueOnce(f.offer);
  await f.profile.run("calibrate");
  expect(f.state().automaticFailure).toBe("calibrate");
  expect(f.state().automatic).toEqual(f.offer);
  expect(f.read).toHaveBeenCalledTimes(2);
  expect(f.state().notice).toBeNull();
});

it.each([
  [{ canDownload: true, canCalibrate: true }, "download"],
  [{ canDownload: false, canCalibrate: true }, "installed"],
  [{ canDownload: false, canCalibrate: false }, "incomplete"],
])("reports the download stage from the refreshed profile %o", async (status, expected) => {
  const f = fixture();
  f.invoke.mockRejectedValueOnce(Error("stopped")).mockResolvedValueOnce({ ...f.offer, ...status });
  await f.profile.run("download");
  expect(f.state().automaticFailure).toBe(expected);
});

it("rejects an unavailable calibration even with a saved choice", async () => {
  const f = fixture();
  f.invoke.mockResolvedValue({ ...f.measured, canCalibrate: false });
  await f.profile.run("calibrate");
  expect(f.state().automaticFailure).toBe("calibrate");
  expect(f.state().notice).toBeNull();
  expect(f.invoke.mock.calls.map(([cmd]) => cmd)).toEqual([
    "automatic_profile",
    "automatic_profile",
  ]);
});

it("keeps a completed download separate from a failed sample", async () => {
  const f = fixture();
  f.invoke
    .mockResolvedValueOnce(f.measured)
    .mockResolvedValueOnce(false)
    .mockRejectedValueOnce(Error("no translation"))
    .mockResolvedValueOnce(f.measured);
  await f.profile.run("download");
  expect(f.state().automaticFailure).toBe("sample");
  expect(f.state().automatic?.canDownload).toBe(false);
  expect(f.state().automatic?.latencyMs).toBeUndefined();
});

it("skips timing when a session is active or starts during calibration", async () => {
  const f = fixture();
  f.state().running = true;
  await f.profile.run("download");
  expect(f.invoke).not.toHaveBeenCalled();
  f.state().running = false;
  f.invoke.mockResolvedValueOnce(f.measured).mockResolvedValueOnce(true);
  await f.profile.run("download");
  expect(f.invoke.mock.calls.map(([cmd]) => cmd)).toEqual([
    "automatic_profile",
    "is_translation_running",
  ]);
  expect(f.state().automatic?.latencyMs).toBeUndefined();
});

it("does not run a sample on the way to Start", async () => {
  const f = fixture();
  const ready = f.profile.beforeStart();
  await vi.waitFor(() => expect(f.state().accelerationOffer).toBe(2));
  f.profile.decide("download");
  expect(await ready).toBe(true);
  expect(f.invoke.mock.calls.map(([cmd]) => cmd)).toEqual([
    "automatic_profile",
    "automatic_profile",
  ]);
  expect(f.state().automatic?.latencyMs).toBeUndefined();
});

it("omits a missing time instead of retaining the previous sample", async () => {
  const f = fixture();
  await f.profile.run("download");
  f.invoke
    .mockResolvedValueOnce(f.measured)
    .mockResolvedValueOnce(false)
    .mockResolvedValueOnce({ translatedText: "Hello" });
  await f.profile.run("calibrate");
  expect(f.state().automatic?.latencyMs).toBeUndefined();
  expect(f.state().automaticFailure).toBeUndefined();
});
