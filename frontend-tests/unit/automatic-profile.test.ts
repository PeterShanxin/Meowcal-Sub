import { afterEach, expect, it, vi } from "vitest";
import { AutomaticProfile } from "../../src/ui/automatic-profile";
import type { UiSnapshot } from "../../src/ui/contracts";
import { defaultSettings } from "../../src/ui/settings-defaults";

function fixture() {
  const offer = {
    offer: true,
    canDownload: true,
    canCalibrate: true,
    downloadBytes: 2_000_000,
    selected: null,
  };
  const measured = { ...offer, offer: false, canDownload: false, selected: "npu" };
  const invoke = vi.fn(async (_cmd: string, { action }: { action: string }) =>
    action === "download" ? measured : offer,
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
  const profile = new AutomaticProfile({
    current: () => snapshot,
    publish: (patch) => {
      snapshot = { ...snapshot, ...patch };
    },
  });
  return { profile, invoke, state: () => snapshot, event: (payload: string) => event({ payload }) };
}
afterEach(() => vi.unstubAllGlobals());

it("holds prewarm for an outstanding offer and starts immediately after a single skip", async () => {
  const f = fixture();
  expect(await f.profile.mayPrewarm()).toBe(false);
  const ready = f.profile.beforeStart();
  await vi.waitFor(() => expect(f.state().accelerationOffer).toBe(2));
  f.profile.decide("skip");
  expect(await ready).toBe(true);
  expect(await f.profile.beforeStart()).toBe(true);
  expect(await f.profile.mayPrewarm()).toBe(true);
  expect(f.invoke.mock.calls.map((c) => c[1].action)).toEqual([null, "claim", "skip"]);
});
it("shows real progress and starts after an optional download fails", async () => {
  const f = fixture();
  await f.profile.listen();
  const ready = f.profile.beforeStart();
  await vi.waitFor(() => expect(f.state().accelerationOffer).toBe(2));
  f.invoke.mockImplementationOnce(async () => {
    f.event("Acceleration 1/2: 50%");
    expect(f.state().notice).toBe("Acceleration file 1/2: 50%");
    throw Error("offline");
  });
  f.profile.decide("download");
  expect(await ready).toBe(true);
  expect(f.state().busy).toBe("idle");
  expect(f.state().notice).toBe("Using the available translation engine");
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
  expect(f.state().automatic?.selected).toBe("npu");
});
