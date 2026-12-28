import { afterEach, describe, expect, it, vi } from "vitest";
import type { PendingUpdate, TauriBridgeApi, UiSnapshot } from "../../src/ui/contracts";
import { UpdateController } from "../../src/ui/update-controller";
import { deriveUpdatePresentation } from "../../src/ui/update-state";

function harness(updates?: TauriBridgeApi["updates"], invoke = vi.fn().mockResolvedValue(null)) {
  const patches: Array<Partial<UiSnapshot>> = [];
  vi.stubGlobal("window", {
    TauriBridge: {
      invoke: (command: string, args?: Record<string, unknown>) =>
        command === "record_update_check" ? Promise.resolve(null) : invoke(command, args),
      isBrowserMode: () => updates === undefined,
      event: { listen: vi.fn(), emit: vi.fn() },
      updates,
    },
  });
  return { controller: new UpdateController((patch) => patches.push(patch)), patches, invoke };
}

function pending(overrides: Partial<PendingUpdate> = {}): PendingUpdate {
  return {
    version: "0.6.7",
    notes: "Fixes",
    install: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("initial state", () => {
  it("keeps Store ownership when the version lookup fails", async () => {
    const { controller } = harness();
    window.TauriBridge.appIdentifier = async () => "com.meowcal.sub.store";
    window.TauriBridge.appVersion = vi.fn().mockRejectedValue(new Error("version unavailable"));
    expect(await controller.initialState()).toEqual({
      update: { kind: "store" },
      storeManaged: true,
      appVersion: null,
    });
  });

  it("keeps the preview usable if its identity lookup fails", async () => {
    const { controller } = harness();
    window.TauriBridge.appIdentifier = vi.fn().mockRejectedValue(new Error("identity unavailable"));
    expect(await controller.initialState()).toEqual({
      update: { kind: "unsupported" },
      appVersion: null,
    });
  });
  it("checks only the Store and opens its listing, even if a GitHub updater is present", async () => {
    const check = vi.fn();
    const { controller, invoke } = harness({ currentVersion: vi.fn(), check, restart: vi.fn() });
    window.TauriBridge.appIdentifier = async () => "com.meowcal.sub.store";
    window.TauriBridge.appVersion = async () => "0.8.6";
    expect(await controller.initialState()).toEqual({
      update: { kind: "store" },
      storeManaged: true,
      appVersion: "0.8.6",
    });
    invoke.mockResolvedValue(true);
    await controller.check();
    expect(invoke).toHaveBeenCalledWith("check_store_update", undefined);
    await controller.install();
    expect(invoke).toHaveBeenCalledWith("open_store_listing", undefined);
    expect(check).not.toHaveBeenCalled();
  });

  it("offers only the matching portable ZIP, without closing the app or installing", async () => {
    const check = vi.fn().mockResolvedValue(pending());
    const restart = vi.fn();
    const { controller, invoke, patches } = harness({ currentVersion: vi.fn(), check, restart });
    window.TauriBridge.appIdentifier = async () => "com.meowcal.sub.portable";
    await controller.initialState();
    await controller.check();
    expect(patches.at(-1)?.update).toEqual({ kind: "upToDate" });

    invoke.mockResolvedValue("0.12.0");
    const day = 86_400_000;
    expect(await controller.checkAutomatic({}, () => day)).toBe(day);
    expect(
      await controller.checkAutomatic({ lastUpdateCheckTimeMs: day }, () => day + 1),
    ).toBeNull();
    expect(patches.at(-1)?.update).toEqual({ kind: "portableAvailable", version: "0.12.0" });
    await controller.install();

    expect(invoke.mock.calls).toEqual([
      ["check_portable_update", undefined],
      ["check_portable_update", undefined],
      ["open_portable_update", { version: "0.12.0" }],
    ]);
    expect(check).not.toHaveBeenCalled();
    expect(restart).not.toHaveBeenCalled();
  });

  it("recognizes the isolated Store development build without an updater", async () => {
    const { controller } = harness();
    window.TauriBridge.appIdentifier = async () => "com.meowcal.sub.store.dev";
    expect(await controller.initialState()).toEqual({
      update: { kind: "store" },
      storeManaged: true,
      appVersion: null,
    });
  });

  it("reports the installed version so the screen can name it", async () => {
    const { controller } = harness({
      currentVersion: vi.fn().mockResolvedValue("0.6.6"),
      check: vi.fn(),
      restart: vi.fn(),
    });

    expect(await controller.initialState()).toEqual({
      update: { kind: "idle" },
      appVersion: "0.6.6",
      installedFromMsi: false,
    });
  });

  it("knows an MSI installation, whose first update asks Windows twice", async () => {
    const { controller, invoke } = harness(
      { currentVersion: vi.fn().mockResolvedValue("0.6.6"), check: vi.fn(), restart: vi.fn() },
      vi.fn().mockResolvedValue(true),
    );

    expect(await controller.initialState()).toEqual({
      update: { kind: "idle" },
      appVersion: "0.6.6",
      installedFromMsi: true,
    });
    expect(invoke).toHaveBeenCalledWith("installed_from_msi", undefined);
  });

  it("stays usable when the app cannot report its own version", async () => {
    const { controller } = harness(
      {
        currentVersion: vi.fn().mockRejectedValue(new Error("no app api")),
        check: vi.fn(),
        restart: vi.fn(),
      },
      vi.fn().mockRejectedValue(new Error("no bundle info")),
    );

    expect(await controller.initialState()).toEqual({
      update: { kind: "idle" },
      appVersion: null,
      installedFromMsi: false,
    });
  });

  it("marks updating unsupported where there is no installation to replace", async () => {
    const { controller } = harness(undefined);

    expect(await controller.initialState()).toEqual({
      update: { kind: "unsupported" },
      appVersion: null,
    });
  });
});

describe("remembered updates", () => {
  function restartHarness() {
    vi.useFakeTimers();
    const values = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    });
    const check = vi.fn();
    const start = async (version = "1.9.0") => {
      const app = harness({ currentVersion: async () => version, check, restart: vi.fn() });
      return { ...app, state: await app.controller.initialState() };
    };
    return { start, check, values };
  }

  it("restores the newer version and joins a live check before installation", async () => {
    const { start, check } = restartHarness();
    const old = pending({ version: "1.10.0" });
    const live = pending({ version: "1.10.1" });
    check.mockResolvedValueOnce(old).mockResolvedValueOnce(live);
    const first = await start();
    await first.controller.check();
    first.controller.dispose();
    const next = await start();
    expect(next.state.update).toEqual({ kind: "available", version: old.version, notes: null });
    expect(check).toHaveBeenCalledOnce();
    const due = next.controller.checkAutomatic({});
    await next.controller.install();
    await due;
    expect(check).toHaveBeenCalledTimes(2);
    expect(old.install).not.toHaveBeenCalled();
    expect(live.install).toHaveBeenCalledOnce();
  });

  it("checks on Install and clears a withdrawn offer without preparing a download", async () => {
    const { start, check } = restartHarness();
    check.mockResolvedValueOnce(pending({ version: "2.0.0" })).mockResolvedValueOnce(null);
    await (await start()).controller.check();
    const next = await start();
    await next.controller.install();
    expect(check).toHaveBeenCalledTimes(2);
    expect(next.patches.at(-1)?.update?.kind).toBe("upToDate");
    expect(next.invoke).not.toHaveBeenCalledWith("prepare_for_update", undefined);
    expect((await start()).state.update.kind).toBe("idle");
  });

  it("retains the offer offline and installs only after a successful live check", async () => {
    const { start, check } = restartHarness();
    const live = pending({ version: "2.0.0" });
    check
      .mockResolvedValueOnce(pending({ version: live.version }))
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(live);
    await (await start()).controller.check();
    const next = await start();
    await next.controller.checkAutomatic({});
    expect(next.patches).toEqual([]);
    expect((await start()).state.update.kind).toBe("available");
    await next.controller.install();
    expect(check).toHaveBeenCalledTimes(3);
    expect(live.install).toHaveBeenCalledOnce();
  });

  it.each(["portable", "store"])(
    "confirms the %s offer through its own channel",
    async (channel) => {
      restartHarness();
      const check = vi.fn();
      const invoke = vi.fn().mockResolvedValue(channel === "store" ? true : "1.10.0");
      async function open(version: string) {
        const { controller } = harness(
          { currentVersion: vi.fn(), check, restart: vi.fn() },
          invoke,
        );
        window.TauriBridge.appIdentifier = async () => "com.meowcal.sub." + channel;
        window.TauriBridge.appVersion = async () => version;
        return { controller, state: await controller.initialState() };
      }
      await (await open("1.9.0")).controller.check();
      const next = await open("1.9.0");
      expect(next.state.update.kind).toBe(channel + "Available");
      await next.controller.install();
      expect(invoke.mock.calls.map(([command]) => command)).toEqual([
        "check_" + channel + "_update",
        "check_" + channel + "_update",
        channel === "store" ? "open_store_listing" : "open_portable_update",
      ]);
      expect(check).not.toHaveBeenCalled();
      expect((await open("1.10.0")).state.update.kind).toBe(channel === "store" ? "store" : "idle");
    },
  );

  it.each(["1.10.0", "1.11.0", "2.0.0"])("forgets the offer permanently on %s", async (version) => {
    const { start, check, values } = restartHarness();
    check.mockResolvedValueOnce(pending({ version: "1.10.0" }));
    await (await start()).controller.check();
    expect(values.size).toBe(1);
    expect((await start(version)).state.update.kind).toBe("idle");
    expect(values.size).toBe(0);
    expect((await start()).state.update.kind).toBe("idle");
  });
});

describe("Store checks", () => {
  async function storeHarness() {
    const githubCheck = vi.fn().mockResolvedValue(pending());
    const result = harness({ currentVersion: vi.fn(), check: githubCheck, restart: vi.fn() });
    window.TauriBridge.appIdentifier = async () => "com.meowcal.sub.store";
    await result.controller.initialState();
    return { ...result, githubCheck };
  }

  it("does not offer a GitHub release before it is available through Microsoft Store", async () => {
    const { controller, githubCheck, invoke, patches } = await storeHarness();
    invoke.mockResolvedValue(false);

    await controller.check();
    await controller.install();

    expect(patches.at(-1)?.update).toEqual({ kind: "upToDate" });
    expect(githubCheck).not.toHaveBeenCalled();
    expect(invoke.mock.calls).toEqual([["check_store_update", undefined]]);
  });

  it("uses the existing once-per-day startup gate and keeps manual checks available", async () => {
    const { controller, invoke, patches } = await storeHarness();
    invoke.mockResolvedValue(true);
    const day = 86_400_000;
    const last = await controller.checkAutomatic({}, () => day);
    expect(last).toBe(day);
    expect(patches.at(-1)?.update).toEqual({ kind: "storeAvailable" });
    expect(
      await controller.checkAutomatic({ lastUpdateCheckTimeMs: last }, () => day + 1),
    ).toBeNull();
    await controller.check();
    expect(invoke.mock.calls).toEqual([
      ["check_store_update", undefined],
      ["check_store_update", undefined],
    ]);
  });

  it("stays quiet if the startup check fails and reports failure for a manual retry", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { controller, githubCheck, invoke, patches } = await storeHarness();
    const message = "Cannot check Microsoft Store for updates right now. Try again.";
    invoke.mockRejectedValue(message);

    await controller.check("automatic");
    expect(patches).toEqual([]);
    await controller.check();

    expect(patches.at(-1)?.update).toEqual({ kind: "error", step: "check", errorKind: "unknown" });
    expect(githubCheck).not.toHaveBeenCalled();
  });
});

describe("checking", () => {
  it("reports being current when the endpoint has nothing newer", async () => {
    const { controller, patches } = harness({
      currentVersion: vi.fn(),
      check: vi.fn().mockResolvedValue(null),
      restart: vi.fn(),
    });

    await controller.check();

    expect(patches.map((patch) => patch.update?.kind)).toEqual(["checking", "upToDate"]);
  });

  it("surfaces a failed check as retryable rather than as up to date", async () => {
    const { controller, patches } = harness({
      currentVersion: vi.fn(),
      check: vi.fn().mockRejectedValue(new Error("endpoint unreachable")),
      restart: vi.fn(),
    });

    await controller.check();

    expect(patches.at(-1)?.update).toEqual({
      kind: "error",
      step: "check",
      errorKind: "unknown",
    });
  });

  // A stale update object surviving a failed re-check would let the user
  // install something the endpoint no longer offers.
  it("forgets the previous answer before checking again", async () => {
    const update = pending();
    const check = vi.fn().mockResolvedValueOnce(update).mockRejectedValueOnce(new Error("offline"));
    const { controller } = harness({ currentVersion: vi.fn(), check, restart: vi.fn() });

    await controller.check();
    await controller.check();
    await controller.install();

    expect(update.install).not.toHaveBeenCalled();
  });

  it("prevents overlapping concurrent checks", async () => {
    let resolveFirst: (value: PendingUpdate | null) => void = () => {};
    const firstCheck = new Promise<PendingUpdate | null>((res) => {
      resolveFirst = res;
    });
    const check = vi.fn().mockReturnValueOnce(firstCheck);
    const { controller } = harness({ currentVersion: vi.fn(), check, restart: vi.fn() });

    const call1 = controller.check();
    const call2 = controller.check();
    resolveFirst(null);
    await Promise.all([call1, call2]);

    expect(check).toHaveBeenCalledTimes(1);
  });
});

describe("automatic checking", () => {
  it("publishes available without publishing checking when update is found", async () => {
    const update = pending();
    const { controller, patches } = harness({
      currentVersion: vi.fn(),
      check: vi.fn().mockResolvedValue(update),
      restart: vi.fn(),
    });

    await controller.check("automatic");

    expect(patches.map((p) => p.update?.kind)).toEqual(["available"]);
    expect(patches[0]?.update).toEqual({
      kind: "available",
      version: update.version,
      notes: update.notes,
    });
  });

  it("publishes upToDate quietly without publishing checking when no update is found", async () => {
    const { controller, patches } = harness({
      currentVersion: vi.fn(),
      check: vi.fn().mockResolvedValue(null),
      restart: vi.fn(),
    });

    await controller.check("automatic");

    expect(patches.map((p) => p.update?.kind)).toEqual(["upToDate"]);
  });

  it("does not recheck a pending update", async () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const update = pending();
    const check = vi
      .fn()
      .mockResolvedValueOnce(update)
      .mockRejectedValueOnce(new Error("network error"));
    const { controller, patches } = harness({ currentVersion: vi.fn(), check, restart: vi.fn() });

    await controller.check("automatic");
    expect(patches.at(-1)?.update?.kind).toBe("available");

    // A second lookup would fail.
    await controller.check("automatic");
    expect(patches.some((p) => p.update?.kind === "error")).toBe(false);
    expect(warnSpy).not.toHaveBeenCalled();
    expect(check).toHaveBeenCalledOnce();

    // The pending update was kept intact and can still be installed
    await controller.install();
    expect(update.install).toHaveBeenCalled();
  });

  it("does not trigger installation during automatic check", async () => {
    const update = pending();
    const { controller } = harness({
      currentVersion: vi.fn(),
      check: vi.fn().mockResolvedValue(update),
      restart: vi.fn(),
    });

    await controller.check("automatic");

    expect(update.install).not.toHaveBeenCalled();
  });

  it("skips checkAutomatic in browser mode", async () => {
    const { controller } = harness(undefined);

    const result = await controller.checkAutomatic({}, () => 12345);

    expect(result).toBeNull();
  });

  it("skips checkAutomatic when autoCheckUpdates is disabled or not due", async () => {
    const check = vi.fn().mockResolvedValue(null);
    const { controller } = harness({ currentVersion: vi.fn(), check, restart: vi.fn() });
    const now = 1_700_000_000_000;

    const disabledResult = await controller.checkAutomatic({ autoCheckUpdates: false }, () => now);
    expect(disabledResult).toBeNull();
    expect(check).not.toHaveBeenCalled();

    const notDueResult = await controller.checkAutomatic(
      { lastUpdateCheckTimeMs: now - 1000 },
      () => now,
    );
    expect(notDueResult).toBeNull();
    expect(check).not.toHaveBeenCalled();
  });

  it("runs checkAutomatic when due and returns clock timestamp", async () => {
    const check = vi.fn().mockResolvedValue(null);
    const { controller } = harness({ currentVersion: vi.fn(), check, restart: vi.fn() });
    const now = 1_700_000_000_000;

    const result = await controller.checkAutomatic({}, () => now);

    expect(result).toBe(now);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("uses default Date.now clock if none provided", async () => {
    const check = vi.fn().mockResolvedValue(null);
    const { controller } = harness({ currentVersion: vi.fn(), check, restart: vi.fn() });
    const now = 1_700_000_000_000;
    vi.spyOn(Date, "now").mockReturnValue(now);

    const result = await controller.checkAutomatic({});

    expect(result).toBe(now);
  });
});

describe("installing", () => {
  it("does nothing when no check has found an update", async () => {
    const { controller, invoke } = harness({
      currentVersion: vi.fn(),
      check: vi.fn().mockResolvedValue(null),
      restart: vi.fn(),
    });

    await controller.check();
    await controller.install();

    expect(invoke).not.toHaveBeenCalled();
  });

  // The installer overwrites files the app is holding open, so the backend has
  // to be quiesced before the download hands off to it.
  it("quiesces the backend before handing off to the installer", async () => {
    const order: string[] = [];
    const invoke = vi.fn(async (command: string) => {
      order.push(command);
      return null;
    });
    const update = pending({
      install: vi.fn(async () => {
        order.push("install");
      }),
    });
    const { controller } = harness(
      { currentVersion: vi.fn(), check: vi.fn().mockResolvedValue(update), restart: vi.fn() },
      invoke,
    );

    await controller.check();
    await controller.install();

    expect(order).toEqual(["prepare_for_update", "install", "finish_update"]);
  });

  it("does not download when the backend refuses to quiesce", async () => {
    const update = pending();
    const invoke = vi.fn().mockRejectedValue(new Error("translation will not stop"));
    const { controller, patches } = harness(
      { currentVersion: vi.fn(), check: vi.fn().mockResolvedValue(update), restart: vi.fn() },
      invoke,
    );

    await controller.check();
    await controller.install();

    expect(update.install).not.toHaveBeenCalled();
    expect(patches.at(-1)?.update).toEqual({
      kind: "error",
      step: "prepare",
    });
    expect(deriveUpdatePresentation(patches.at(-1)!.update!, null).headline).toBe(
      "Update preparation failed",
    );
    invoke.mockResolvedValue(null);
    await controller.install();
    expect(update.install).toHaveBeenCalledOnce();
  });

  it("turns the plugin's chunk events into a rising percentage", async () => {
    const update = pending({
      install: vi.fn(async (onProgress: (event: never) => void) => {
        const emit = onProgress as unknown as (event: unknown) => void;
        emit({ event: "Started", data: { contentLength: 100 } });
        emit({ event: "Progress", data: { chunkLength: 40 } });
        emit({ event: "Progress", data: { chunkLength: 40 } });
        emit({ event: "Finished" });
      }),
    });
    const { controller, patches } = harness({
      currentVersion: vi.fn(),
      check: vi.fn().mockResolvedValue(update),
      restart: vi.fn(),
    });

    await controller.check();
    await controller.install();

    const percentages = patches
      .map((patch) => patch.update)
      .filter((status) => status?.kind === "downloading")
      .map((status) => (status.kind === "downloading" ? status.percent : undefined));
    expect(percentages).toEqual([null, 0, 40, 80]);
    expect(patches.at(-1)?.update).toEqual({ kind: "restarting" });
  });

  // The install ends this process, so a UI that still says a session is running
  // would be the last thing on screen before it disappears.
  it("stops claiming translation is running once the handoff starts", async () => {
    const update = pending();
    const { controller, patches } = harness({
      currentVersion: vi.fn(),
      check: vi.fn().mockResolvedValue(update),
      restart: vi.fn(),
    });

    await controller.check();
    await controller.install();

    expect(patches.some((patch) => patch.running === false)).toBe(true);
  });

  it("restarts into the installed version when the process survives the install", async () => {
    const restart = vi.fn().mockResolvedValue(undefined);
    const { controller } = harness({
      currentVersion: vi.fn(),
      check: vi.fn().mockResolvedValue(pending()),
      restart,
    });

    await controller.check();
    await controller.install();

    expect(restart).toHaveBeenCalledOnce();
  });

  it("keeps an interrupted download and goes on from it at the next try", async () => {
    let tries = 0;
    const update = pending({
      install: vi.fn(async (onProgress: (event: never) => void) => {
        const emit = onProgress as unknown as (event: unknown) => void;
        if (++tries === 1) {
          emit({ event: "Started", data: { contentLength: 100, received: 0 } });
          emit({ event: "Progress", data: { chunkLength: 42 } });
          emit({ event: "Started", data: { contentLength: 100, received: 42 } });
          throw "Could not download the update.";
        }
        emit({ event: "Started", data: { contentLength: 100, received: 42 } });
        emit({ event: "Progress", data: { chunkLength: 58 } });
        emit({ event: "Finished" });
      }),
    });
    const check = vi.fn().mockResolvedValue(update);
    const { controller, patches } = harness({ currentVersion: vi.fn(), check, restart: vi.fn() });

    await controller.check();
    await controller.install();
    expect(patches.at(-1)?.update).toMatchObject({ kind: "interrupted", percent: 42 });
    expect(update.close).not.toHaveBeenCalled();

    patches.length = 0;
    await controller.install();
    const percentages = patches.map(({ update: status }) =>
      status?.kind === "downloading" ? status.percent : status?.kind,
    );
    expect(percentages).toEqual(["preparing", 42, 42, 100, "installing", "restarting"]);
    expect(check).toHaveBeenCalledOnce();
    expect(update.close).toHaveBeenCalledOnce();
  });

  it("does not go back to downloading when the last event follows the failure", async () => {
    let late!: (event: unknown) => void;
    const update = pending({
      install: vi.fn(async (onProgress: (event: never) => void) => {
        late = onProgress as unknown as (event: unknown) => void;
        late({ event: "Started", data: { contentLength: 1000, received: 0 } });
        late({ event: "Progress", data: { chunkLength: 998 } });
        throw "Could not download the update.";
      }),
    });
    const check = vi.fn().mockResolvedValue(update);
    const { controller, patches } = harness({ currentVersion: vi.fn(), check, restart: vi.fn() });
    await controller.check();
    await controller.install();
    // 99.8% is not a whole file.
    expect(patches.at(-1)?.update).toMatchObject({ kind: "interrupted", percent: 99 });

    late({ event: "Started", data: { contentLength: 1000, received: 640 } });
    expect(patches.at(-1)?.update).toMatchObject({ kind: "interrupted", percent: 64 });
  });

  it("offers a new check when nothing arrived or the source refuses the file", async () => {
    const cases = [
      { received: 0, message: "Could not download the update.", label: "Try again" },
      {
        received: 64,
        message: "This update can no longer be downloaded. Check for updates again.",
        label: "Check for updates",
      },
    ];
    for (const { received, message, label } of cases) {
      const update = pending({
        install: vi.fn(async (onProgress: (event: never) => void) => {
          (onProgress as unknown as (event: unknown) => void)({
            event: "Started",
            data: { contentLength: 100, received },
          });
          throw message;
        }),
      });
      const check = vi.fn().mockResolvedValue(update);
      const { controller, patches } = harness({ currentVersion: vi.fn(), check, restart: vi.fn() });
      await controller.check();
      await controller.install();
      const shown = deriveUpdatePresentation(patches.at(-1)!.update!, "0.6.6");
      expect(shown).toMatchObject({ action: "check", actionLabel: label, actionDisabled: false });

      await controller.check();
      expect(update.close).toHaveBeenCalled();
      expect(patches.at(-1)?.update).toMatchObject({ kind: "available" });
    }
  });

  it("does not claim a kept part when the download is complete but cannot be installed", async () => {
    const update = pending({
      install: vi.fn(async (onProgress: (event: never) => void) => {
        (onProgress as unknown as (event: unknown) => void)({ event: "Finished" });
        throw "Could not start the update installer. Try again.";
      }),
    });
    const { controller, patches } = harness({
      currentVersion: vi.fn(),
      check: vi.fn().mockResolvedValue(update),
      restart: vi.fn(),
    });

    await controller.check();
    await controller.install();

    expect(patches.at(-1)?.update).toEqual({
      kind: "error",
      step: "install",
    });
    expect(deriveUpdatePresentation(patches.at(-1)!.update!, null)).toMatchObject({
      headline: "Installer failed to start",
      action: "install",
      actionLabel: "Retry installation",
    });
    expect(update.close).not.toHaveBeenCalled();
    await controller.install();
    expect(update.install).toHaveBeenCalledTimes(2);
    controller.dispose();
    expect(update.close).toHaveBeenCalledOnce();
  });
});

describe("update recovery", () => {
  it.each(["store", "portable"] as const)(
    "reopens the same %s page without checking again",
    async (step) => {
      const { controller, patches, invoke } = harness();
      window.TauriBridge.appIdentifier = async () => "com.meowcal.sub." + step;
      await controller.initialState();
      invoke
        .mockResolvedValueOnce(step === "store" ? true : "1.2.3")
        .mockRejectedValueOnce("private");
      await controller.check();
      await controller.install();
      const status = patches.at(-1)!.update!;
      expect(status).toEqual({ kind: "error", step });
      expect(deriveUpdatePresentation(status, null)).toMatchObject({
        headline:
          step === "store" ? "Couldn’t open Microsoft Store" : "Couldn’t open the download page",
        action: "open",
        actionLabel: step === "store" ? "Open Microsoft Store" : "Open download page",
      });
      await controller.install();
      const open =
        step === "store"
          ? ["open_store_listing", undefined]
          : ["open_portable_update", { version: "1.2.3" }];
      expect(invoke.mock.calls.slice(1)).toEqual([open, open]);
      expect(patches.at(-1)?.update?.kind).toBe(step + "Available");
    },
  );

  it("keeps the installer failure when Finished arrives late", async () => {
    let late!: Parameters<PendingUpdate["install"]>[0];
    const update = pending({
      install: async (emit) => {
        late = emit;
        throw new Error("UPDATE_INSTALL_FAILED");
      },
    });
    const { controller, patches } = harness({
      currentVersion: vi.fn(),
      check: vi.fn().mockResolvedValue(update),
      restart: vi.fn(),
    });
    await controller.check();
    await controller.install();
    late({ event: "Finished" });
    expect(patches.at(-1)?.update).toEqual({ kind: "error", step: "install" });
    expect(patches.some((patch) => patch.running === false)).toBe(true);
    controller.dispose();
  });

  it("discards a rejected update and ignores late progress", async () => {
    let late!: Parameters<PendingUpdate["install"]>[0];
    const update = pending({
      install: async (emit) => {
        late = emit;
        throw "UPDATE_UNVERIFIED";
      },
    });
    const check = vi.fn().mockResolvedValueOnce(update).mockResolvedValue(null);
    const restart = vi.fn();
    const { controller, patches } = harness({ check, currentVersion: vi.fn(), restart });
    await controller.check();
    await controller.install();
    late({ event: "Started", data: { received: 50, contentLength: 100 } });
    const status = patches.at(-1)!.update!;
    expect(status).toEqual({ kind: "error", step: "verify" });
    expect(deriveUpdatePresentation(status, null)).toMatchObject({
      headline: "Update verification failed",
      detail: expect.stringContaining("discarded"),
      action: "check",
    });
    expect(update.close).toHaveBeenCalledOnce();
    await controller.check();
    expect(check).toHaveBeenCalledTimes(2);
    expect(restart).not.toHaveBeenCalled();
  });

  it("retries only the restart after installation", async () => {
    const update = pending();
    const restart = vi.fn().mockRejectedValueOnce("private").mockResolvedValue(undefined);
    const check = vi.fn().mockResolvedValue(update);
    const { controller, patches, invoke } = harness({ check, currentVersion: vi.fn(), restart });
    await controller.check();
    await controller.install();
    const status = patches.at(-1)!.update!;
    expect(status).toEqual({ kind: "error", step: "restart" });
    expect(deriveUpdatePresentation(status, null)).toMatchObject({
      headline: "Restart failed",
      detail: expect.stringMatching(/may already be installed.*reopen/),
      action: "restart",
      actionLabel: "Retry restart",
    });
    await controller.install();
    expect(restart).toHaveBeenCalledTimes(2);
    expect(check).toHaveBeenCalledOnce();
    expect(invoke.mock.calls.map(([command]) => command)).toEqual([
      "prepare_for_update",
      "finish_update",
    ]);
    expect(update.install).toHaveBeenCalledOnce();
    expect(update.close).toHaveBeenCalledOnce();
  });
});

describe("in-flight check promotion", () => {
  it("promotes in-flight automatic check to manual when user triggers manual check", async () => {
    let resolveCheck!: (val: unknown) => void;
    const checkPromise = new Promise((resolve) => {
      resolveCheck = resolve;
    });
    const check = vi.fn().mockReturnValue(checkPromise);
    const { controller, patches } = harness({ currentVersion: vi.fn(), check, restart: vi.fn() });

    const autoCheck = controller.check("automatic");
    expect(patches).toEqual([]);

    const manualCheck = controller.check("manual");

    expect(patches).toEqual([{ update: { kind: "checking" }, error: null, notice: null }]);

    resolveCheck(null);
    await Promise.all([autoCheck, manualCheck]);

    expect(check).toHaveBeenCalledTimes(1);
    expect(patches.at(-1)?.update).toEqual({ kind: "upToDate" });
  });

  it("surfaces network error in UI when in-flight automatic check was promoted to manual", async () => {
    let rejectCheck!: (err: Error) => void;
    const checkPromise = new Promise((_, reject) => {
      rejectCheck = reject;
    });
    const check = vi.fn().mockReturnValue(checkPromise);
    const { controller, patches } = harness({ currentVersion: vi.fn(), check, restart: vi.fn() });

    const autoCheck = controller.check("automatic");
    const manualCheck = controller.check("manual");

    expect(patches).toEqual([{ update: { kind: "checking" }, error: null, notice: null }]);

    rejectCheck(new Error("network failure"));
    await Promise.all([autoCheck, manualCheck]);

    expect(check).toHaveBeenCalledTimes(1);
    expect(patches.at(-1)?.update).toEqual({
      kind: "error",
      step: "check",
      errorKind: "network",
    });
  });

  it("surfaces available update when in-flight automatic check was promoted to manual", async () => {
    let resolveCheck!: (val: unknown) => void;
    const checkPromise = new Promise((resolve) => {
      resolveCheck = resolve;
    });
    const check = vi.fn().mockReturnValue(checkPromise);
    const update = pending();
    const { controller, patches } = harness({ currentVersion: vi.fn(), check, restart: vi.fn() });

    const autoCheck = controller.check("automatic");
    const manualCheck = controller.check("manual");

    resolveCheck(update);
    await Promise.all([autoCheck, manualCheck]);

    expect(check).toHaveBeenCalledTimes(1);
    expect(patches.at(-1)?.update).toEqual({
      kind: "available",
      version: update.version,
      notes: update.notes,
    });
  });

  it("deduplicates multiple manual checks while automatic check is in flight", async () => {
    let resolveCheck!: (val: unknown) => void;
    const checkPromise = new Promise((resolve) => {
      resolveCheck = resolve;
    });
    const check = vi.fn().mockReturnValue(checkPromise);
    const { controller, patches } = harness({ currentVersion: vi.fn(), check, restart: vi.fn() });

    const autoCheck = controller.check("automatic");
    const manualCheck1 = controller.check("manual");
    const manualCheck2 = controller.check("manual");

    expect(patches.filter((p) => p.update?.kind === "checking")).toHaveLength(1);

    resolveCheck(null);
    await Promise.all([autoCheck, manualCheck1, manualCheck2]);

    expect(check).toHaveBeenCalledTimes(1);
    expect(patches.at(-1)?.update).toEqual({ kind: "upToDate" });
  });
});
