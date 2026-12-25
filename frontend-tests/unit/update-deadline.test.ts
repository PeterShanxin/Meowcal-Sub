import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PendingUpdate, UiSnapshot } from "../../src/ui/contracts";
import { UpdateController } from "../../src/ui/update-controller";
import { deriveUpdatePresentation, UPDATE_CHECK_TIMEOUT_MS } from "../../src/ui/update-state";

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function update(version = "0.9.1"): PendingUpdate {
  return {
    version,
    notes: null,
    install: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
  };
}

function harness(check: ReturnType<typeof vi.fn>) {
  const patches: Array<Partial<UiSnapshot>> = [];
  const invoke = vi.fn().mockResolvedValue(null);
  vi.stubGlobal("window", {
    TauriBridge: {
      invoke,
      isBrowserMode: () => false,
      updates: { currentVersion: vi.fn(), check, restart: vi.fn() },
    },
  });
  const controller = new UpdateController((patch) => patches.push(patch));
  return { controller, patches, invoke };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date", "performance"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("update check deadline", () => {
  it("ends a hung metadata check at the whole-check deadline and enables retry", async () => {
    const first = deferred<PendingUpdate | null>();
    const check = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValueOnce(null);
    const { controller, patches } = harness(check);
    const request = controller.check();

    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_TIMEOUT_MS - 1);
    expect(patches.at(-1)?.update?.kind).toBe("checking");
    await vi.advanceTimersByTimeAsync(1);
    await request;

    const status = patches.at(-1)?.update;
    expect(status).toMatchObject({
      kind: "error",
      step: "check",
      errorKind: "timeout",
    });
    expect(deriveUpdatePresentation(status!, "0.9.0")).toMatchObject({
      action: "check",
      actionDisabled: false,
    });
    expect(UPDATE_CHECK_TIMEOUT_MS).toBe(18_000);
    expect(check).toHaveBeenCalledWith({ timeout: 8_000 });
    await controller.check();
    expect(patches.at(-1)?.update?.kind).toBe("upToDate");
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("joins the automatic check's remaining deadline after manual takeover", async () => {
    const check = vi.fn(() => new Promise<PendingUpdate | null>(() => {}));
    const { controller, patches, invoke } = harness(check);
    const automatic = controller.check("automatic");
    await vi.advanceTimersByTimeAsync(8_000);
    expect(patches).toEqual([]);
    const manual = controller.check();
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_TIMEOUT_MS - 8_001);
    expect(patches.at(-1)?.update?.kind).toBe("checking");
    await vi.advanceTimersByTimeAsync(1);
    await Promise.all([automatic, manual]);

    expect(check).toHaveBeenCalledTimes(1);
    expect(patches.at(-1)?.update?.kind).toBe("error");
    const events = invoke.mock.calls
      .filter(([name]) => name === "record_update_check")
      .map(([, args]) => args.event);
    expect(events).toEqual([
      expect.objectContaining({
        source: "automatic",
        intent: "automatic",
        phase: "started",
        elapsedMs: 0,
      }),
      expect.objectContaining({
        source: "automatic",
        intent: "manual",
        phase: "manualTakeover",
        elapsedMs: 8_000,
      }),
      expect.objectContaining({
        source: "automatic",
        intent: "manual",
        phase: "finished",
        elapsedMs: UPDATE_CHECK_TIMEOUT_MS,
        result: "timeout",
        errorKind: "timeout",
      }),
    ]);
  });

  it("keeps an automatic timeout quiet", async () => {
    const { controller, patches } = harness(vi.fn(() => new Promise(() => {})));
    const next = controller.check("automatic");
    await vi.advanceTimersByTimeAsync(UPDATE_CHECK_TIMEOUT_MS);
    await next;
    expect(patches).toEqual([]);
  });

  it.each(["resolve", "reject"] as const)(
    "ignores a late %s from a timed-out request",
    async (outcome) => {
      const first = deferred<PendingUpdate | null>();
      const second = deferred<PendingUpdate | null>();
      const check = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
      const { controller, patches } = harness(check);
      const old = controller.check();
      await vi.advanceTimersByTimeAsync(UPDATE_CHECK_TIMEOUT_MS);
      await old;
      const retry = controller.check();
      const stale = update("9.0.0");
      if (outcome === "resolve") first.resolve(stale);
      else first.reject(new Error("late network failure"));
      await vi.advanceTimersByTimeAsync(1);
      expect(patches.at(-1)?.update?.kind).toBe("checking");
      second.resolve(null);
      await retry;
      expect(patches.at(-1)?.update?.kind).toBe("upToDate");
      expect(stale.close).toHaveBeenCalledTimes(outcome === "resolve" ? 1 : 0);
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it("clears the deadline on success and does not time out downloading", async () => {
    const download = deferred<void>();
    const found = update();
    found.install = vi.fn(() => download.promise);
    const { controller, patches } = harness(vi.fn().mockResolvedValue(found));
    await controller.check();
    expect(vi.getTimerCount()).toBe(0);
    const installation = controller.install();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(patches.at(-1)?.update?.kind).toBe("downloading");
    download.resolve();
    await installation;
    expect(patches.at(-1)?.update?.kind).toBe("restarting");
  });

  it("cancels a pending check on disposal and releases its late update", async () => {
    const first = deferred<PendingUpdate | null>();
    const { controller, patches, invoke } = harness(vi.fn(() => first.promise));
    const request = controller.check();
    controller.dispose();
    await request;
    const found = update();
    first.resolve(found);
    await vi.advanceTimersByTimeAsync(1);
    expect(found.close).toHaveBeenCalledOnce();
    expect(patches.map((patch) => patch.update?.kind)).toEqual(["checking"]);
    expect(invoke).toHaveBeenCalledWith("record_update_check", {
      event: expect.objectContaining({ result: "cancelled" }),
    });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("releases a superseded update and any pending update when disposed", async () => {
    const found = update();
    const next = update("0.9.2");
    const { controller } = harness(
      vi.fn().mockResolvedValueOnce(found).mockResolvedValueOnce(next),
    );
    await controller.check();
    await controller.check();
    expect(found.close).toHaveBeenCalledOnce();
    controller.dispose();
    expect(next.close).toHaveBeenCalledOnce();
    await controller.check();
    await controller.install();
    expect(next.install).not.toHaveBeenCalled();
  });

  it("classifies native timeout and network failures without logging private details", async () => {
    const check = vi
      .fn()
      .mockRejectedValueOnce(new Error("request timed out https://private.example/?key=secret"))
      .mockRejectedValueOnce(new Error("dns error private-host"))
      .mockRejectedValueOnce(new Error("manifest invalid"));
    const { controller, patches, invoke } = harness(check);
    await controller.check();
    expect(patches.at(-1)?.update).toMatchObject({
      kind: "error",
      step: "check",
      errorKind: "timeout",
    });
    await controller.check();
    await controller.check();
    expect(JSON.stringify(patches)).not.toMatch(/secret|private-host/);
    const outcomes = invoke.mock.calls
      .filter(([, args]) => args.event.phase === "finished")
      .map(([, args]) => args.event);
    expect(outcomes.map((event) => event.errorKind)).toEqual(["timeout", "network", "unknown"]);
    expect(JSON.stringify(outcomes)).not.toContain("secret");
    expect(JSON.stringify(outcomes)).not.toContain("private-host");
  });

  it("does not let diagnostic-write failures change the update result", async () => {
    const { controller, patches, invoke } = harness(vi.fn().mockResolvedValue(null));
    invoke.mockRejectedValue(new Error("log unavailable"));
    await controller.check();
    expect(patches.at(-1)?.update?.kind).toBe("upToDate");
  });

  it("keeps the install resource owned through preparation, download, and page disposal", async () => {
    const preparation = deferred<void>();
    const download = deferred<void>();
    const found = update();
    found.install = vi.fn(() => download.promise);
    const check = vi.fn().mockResolvedValue(found);
    const { controller, invoke, patches } = harness(check);
    invoke.mockImplementation((command) =>
      command === "prepare_for_update" ? preparation.promise : Promise.resolve(null),
    );
    await controller.check();
    const installation = controller.install();
    await controller.install();
    await controller.check("automatic");
    expect(await controller.checkAutomatic({})).toBeNull();
    expect(found.close).not.toHaveBeenCalled();
    expect(found.install).not.toHaveBeenCalled();
    preparation.resolve();
    await vi.advanceTimersByTimeAsync(30_000);
    expect(found.install).toHaveBeenCalledOnce();
    await controller.check();
    expect(check).toHaveBeenCalledOnce();
    controller.dispose();
    expect(found.close).not.toHaveBeenCalled();
    download.resolve();
    await installation;
    expect(found.close).toHaveBeenCalledOnce();
    expect(patches.at(-1)?.update?.kind).toBe("downloading");
    expect(invoke.mock.calls.filter(([command]) => command === "prepare_for_update")).toHaveLength(
      1,
    );
  });

  it("does not start the installer during a manual metadata check", async () => {
    const found = update();
    const next = deferred<PendingUpdate | null>();
    const { controller, invoke } = harness(
      vi.fn().mockResolvedValueOnce(found).mockReturnValueOnce(next.promise),
    );
    await controller.check("automatic");
    const checking = controller.check("manual");
    await controller.install();
    expect(found.install).not.toHaveBeenCalled();
    expect(invoke.mock.calls.some(([command]) => command === "prepare_for_update")).toBe(false);
    next.resolve(null);
    await checking;
    expect(found.close).toHaveBeenCalledOnce();
  });

  it("leaves a pending update alone until the user installs it", async () => {
    const found = update();
    const check = vi.fn().mockResolvedValueOnce(found).mockResolvedValue(null);
    const { controller } = harness(check);
    await controller.check();
    expect(await controller.checkAutomatic({})).toBeNull();
    expect(check).toHaveBeenCalledOnce();
    expect(found.close).not.toHaveBeenCalled();
    await controller.install();
    expect(found.install).toHaveBeenCalledOnce();
  });

  it("discards a late result after automatic checks are turned off", async () => {
    const background = deferred<PendingUpdate | null>();
    const { controller, patches, invoke } = harness(vi.fn(() => background.promise));
    const checking = controller.checkAutomatic({});
    await vi.advanceTimersByTimeAsync(0);
    controller.cancelAutomatic();
    expect(await checking).toBeNull();
    const stale = update();
    background.resolve(stale);
    await vi.advanceTimersByTimeAsync(0);
    expect(stale.close).toHaveBeenCalledOnce();
    expect(patches).toEqual([]);
    expect(invoke).toHaveBeenCalledWith("record_update_check", {
      event: expect.objectContaining({ source: "automatic", result: "cancelled" }),
    });
  });

  it.each(["downloading", "installing", "interrupted", "restarting", "error"])(
    "preserves %s on a due tick",
    async (kind) => {
      const found = update();
      const transfer = deferred<void>();
      found.install = vi.fn(async (progress) => {
        if (kind === "installing") progress({ event: "Finished" });
        if (kind === "interrupted") throw new Error("network");
        if (kind === "error") throw new Error("UPDATE_UNVERIFIED");
        if (kind !== "restarting") await transfer.promise;
      });
      const check = vi.fn().mockResolvedValueOnce(found).mockResolvedValue(null);
      const { controller, patches } = harness(check);
      await controller.check();
      const installation = controller.install();
      await vi.advanceTimersByTimeAsync(86_400_000);
      expect(patches.at(-1)?.update?.kind).toBe(kind);
      const closes = vi.mocked(found.close).mock.calls.length;
      expect(await controller.checkAutomatic({})).toBeNull();
      expect(check).toHaveBeenCalledOnce();
      expect(found.close).toHaveBeenCalledTimes(closes);
      expect(patches.at(-1)?.update?.kind).toBe(kind);
      transfer.resolve();
      await installation;
    },
  );

  it("lets a daily check replace a failed manual check, but not with another failure", async () => {
    const check = vi
      .fn()
      .mockRejectedValueOnce(new Error("network"))
      .mockRejectedValueOnce(new Error("network"))
      .mockResolvedValue(null);
    const { controller, patches } = harness(check);
    await controller.check();
    const shown = patches.length;
    expect(await controller.checkAutomatic({})).toBeNull();
    expect(patches).toHaveLength(shown);
    expect(patches.at(-1)?.update?.kind).toBe("error");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(await controller.checkAutomatic({})).not.toBeNull();
    expect(patches.at(-1)?.update?.kind).toBe("upToDate");
  });

  it("asks again after a failed automatic check, and waits longer each time", async () => {
    const minute = 60_000;
    let now = 1_700_000_000_000;
    const check = vi.fn().mockRejectedValue(new Error("network"));
    const { controller } = harness(check);
    const due = { lastUpdateCheckTimeMs: now - 86_400_000 };
    /** Follow the native tick until the next check, and say how long that took. */
    const nextCheck = async () => {
      const calls = check.mock.calls.length;
      for (let waited = 0; ; waited += 1, now += minute) {
        const answeredAt = await controller.checkAutomatic(due, () => now);
        if (check.mock.calls.length > calls) return { waited, answeredAt };
      }
    };
    const waits = [];
    for (let attempt = 0; attempt < 6; attempt += 1) waits.push(await nextCheck());
    expect(waits).toEqual([0, 1, 5, 15, 60, 60].map((waited) => ({ waited, answeredAt: null })));

    check.mockResolvedValueOnce(null);
    const answered = await nextCheck();
    expect(answered).toEqual({ waited: 60, answeredAt: now });
    // A clock set back must not leave the app waiting for the old time.
    now -= 3 * 86_400_000;
    expect((await nextCheck()).waited).toBe(0);
    now -= 3 * 86_400_000;
    expect((await nextCheck()).waited).toBe(0);
  });

  it.each([
    ["the PC slept", (now: number) => now + 8 * 3_600_000, false],
    ["a manual check was answered", (now: number) => now, true],
  ])("starts with the short wait again after %s", async (_name, later, manual) => {
    let now = 1_700_000_000_000;
    const check = vi.fn().mockRejectedValue(new Error("network"));
    const { controller } = harness(check);
    const due = { lastUpdateCheckTimeMs: now - 86_400_000 };
    for (const minutes of [0, 1, 5, 15]) {
      now += minutes * 60_000;
      await controller.checkAutomatic(due, () => now);
    }
    expect(check).toHaveBeenCalledTimes(4);
    if (manual) {
      check.mockResolvedValueOnce(null);
      await controller.check("manual");
    }
    check.mockClear();
    now = later(now);
    await controller.checkAutomatic(due, () => now);
    now += 60_000;
    await controller.checkAutomatic(due, () => now);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("does not record cancelled automatic checks as completed", async () => {
    const { controller } = harness(vi.fn(() => new Promise(() => {})));
    const checking = controller.checkAutomatic({});
    controller.dispose();
    expect(await checking).toBeNull();
    expect(await controller.checkAutomatic({})).toBeNull();
  });
});
