import { afterEach, expect, it, vi } from "vitest";
import { AppController } from "../../src/ui/app-controller";
import type { StartAreas } from "../../src/ui/contracts";

async function fixture(
  startError?: unknown,
  reportFailure: boolean | Error = true,
  afterRefresh = "ready",
  areas: StartAreas = "last",
  focusFirst = false,
) {
  const listeners = new Map<string, (event: { payload: unknown }) => void>();
  let finish!: (success: boolean) => void;
  const warming = new Promise<boolean>((resolve) => (finish = resolve));
  const emit = (name: string, payload: unknown) => listeners.get(name)?.({ payload });
  const invoke = vi.fn(async (name: string, _args?: { requestId?: string }) => {
    if (name === "get_settings") return {};
    if (name === "get_capture_region") return { x: 1, y: 100, width: 100, height: 50 };
    if (name === "get_engine_status") return { phase: "ready" };
    if (name === "refresh_engine_status") {
      if (!(await warming)) throw new Error("Model unavailable");
      return { phase: afterRefresh };
    }
    if (name === "fail_translation_preparation") {
      if (reportFailure instanceof Error) throw reportFailure;
      return reportFailure;
    }
    if (name === "start_translation" && startError) throw startError;
  });
  const bridge = {
    isBrowserMode: vi.fn(() => true),
    invoke,
    event: {
      emit: vi.fn(),
      listen: async (name: string, cb: (event: { payload: unknown }) => void) => {
        listeners.set(name, cb);
        return () => {
          if (listeners.get(name) === cb) listeners.delete(name);
        };
      },
    },
  };
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  vi.stubGlobal("window", { TauriBridge: bridge, setTimeout, clearTimeout });
  const controller = new AppController(() => {});
  await controller.initialize();
  bridge.isBrowserMode.mockReturnValue(false);
  const refresh = focusFirst ? controller.refresh() : undefined;
  const started = controller.start(areas);
  if (focusFirst) await vi.waitFor(() => expect(listeners.has("engine-ready-progress")).toBe(true));
  else await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("refresh_engine_status"));
  const requestId = invoke.mock.calls.find(([name]) => name === "prepare_translation")?.[1]
    ?.requestId;
  return { controller, invoke, emit, started, finish, requestId, listeners, refresh };
}
afterEach(() => vi.unstubAllGlobals());

it("stops immediately while Start waits for Home's focus check", async () => {
  const { controller, invoke, started, finish, refresh } = await fixture(
    undefined,
    true,
    "ready",
    "last",
    true,
  );
  try {
    await controller.stop();
    expect(controller.current()).toMatchObject({ busy: "idle", running: false });
    finish(true);
    await Promise.all([refresh, started]);
    expect(invoke.mock.calls.filter(([name]) => name === "refresh_engine_status")).toHaveLength(1);
    expect(invoke.mock.calls.map(([name]) => name)).not.toContain("start_translation");
  } finally {
    finish(true);
    controller.dispose();
  }
});

it("focus during initial status preserves Start", async () => {
  const { controller, invoke, started, finish } = await fixture();
  try {
    const refresh = controller.refresh();
    finish(true);
    await Promise.all([started, refresh]);
    const calls = (command: string) => invoke.mock.calls.filter(([name]) => name === command);
    expect(calls("start_translation")).toHaveLength(1);
    expect(calls("refresh_engine_status")).toHaveLength(1);
  } finally {
    controller.dispose();
  }
});

it.each(["stop", "cancel", "exit", "dispose"])(
  "does not load a model from a late status reply after %s",
  async (action) => {
    const { controller, listeners, invoke, emit, requestId, started, finish } = await fixture(
      undefined,
      true,
      "notRunning",
    );
    try {
      expect(listeners.has("engine-ready-progress")).toBe(true);
      if (action === "stop") await controller.stop();
      if (action === "cancel") emit("translation-preparation-cancelled", { requestId });
      if (action === "exit") emit("translation-exited", {});
      if (action === "dispose") controller.dispose();
      const attached = listeners.has("engine-ready-progress");
      finish(true);
      await started;
      expect.soft(attached).toBe(false);
      expect.soft(invoke).not.toHaveBeenCalledWith("make_engine_ready");
      expect(listeners.has("engine-ready-progress")).toBe(false);
      expect(invoke.mock.calls.map(([name]) => name)).not.toContain("start_translation");
      expect(invoke.mock.calls.map(([name]) => name)).not.toContain("fail_translation_preparation");
    } finally {
      finish(true);
      controller.dispose();
    }
  },
);

it("keeps the next Start subscribed when the cancelled refresh finishes", async () => {
  const { controller, listeners, invoke, emit, requestId, started, finish } = await fixture(
    undefined,
    true,
    "notRunning",
  );
  let resume!: () => void;
  const pending = new Promise<void>((resolve) => {
    resume = resolve;
  });
  try {
    emit("translation-preparation-cancelled", { requestId });
    invoke.mockImplementation(async (name) => {
      if (name !== "refresh_engine_status") return;
      await pending;
      return { phase: "ready" };
    });
    const next = controller.start("last");
    const calls = (command: string) => invoke.mock.calls.filter(([name]) => name === command);
    await vi.waitFor(() => expect(calls("refresh_engine_status")).toHaveLength(2));
    finish(true);
    await started;
    expect.soft(invoke).not.toHaveBeenCalledWith("make_engine_ready");
    expect.soft(listeners.has("engine-ready-progress")).toBe(true);
    const refresh = controller.refresh();
    resume();
    await Promise.all([next, refresh]);
    expect(calls("refresh_engine_status")).toHaveLength(2);
    expect(calls("start_translation")).toHaveLength(1);
    expect(calls("start_translation")[0][1]?.requestId).not.toBe(requestId);
    expect(controller.current().running).toBe(true);
    expect(listeners.has("engine-ready-progress")).toBe(false);
  } finally {
    finish(true);
    resume();
    controller.dispose();
  }
});

it.each(["ready", "failed", "cancelled"] as const)(
  "shows the overlay while warming and handles %s",
  async (outcome) => {
    const { controller, invoke, emit, started, finish, requestId } = await fixture();
    try {
      expect(requestId).toEqual(expect.any(String));
      expect(invoke.mock.calls.findIndex(([n]) => n === "prepare_translation")).toBeLessThan(
        invoke.mock.calls.findIndex(([n]) => n === "refresh_engine_status"),
      );
      expect(controller.current().busy).toBe("warming");
      if (outcome === "cancelled") {
        emit("translation-preparation-cancelled", { requestId: "older" });
        expect(controller.current().busy).toBe("warming");
        emit("translation-preparation-cancelled", { requestId });
        expect(controller.current()).toMatchObject({ busy: "idle", running: false, error: null });
      }
      finish(outcome === "ready");
      await started;
      expect(invoke.mock.calls.filter(([n]) => n === "start_translation")).toHaveLength(
        outcome === "ready" ? 1 : 0,
      );
      expect(invoke.mock.calls.filter(([n]) => n === "fail_translation_preparation")).toHaveLength(
        outcome === "failed" ? 1 : 0,
      );
      expect(controller.current()).toMatchObject({
        busy: "idle",
        running: outcome === "ready",
        error: outcome === "failed" ? "Model unavailable" : null,
      });
    } finally {
      finish(true);
      controller.dispose();
    }
  },
);

it("routes a warming failure through Rust even when Home is not visible", async () => {
  const { controller, invoke, started, finish, requestId } = await fixture();
  try {
    finish(false);
    await started;
    expect(invoke).toHaveBeenCalledWith("fail_translation_preparation", {
      requestId,
      message: "Model unavailable",
    });
  } finally {
    controller.dispose();
  }
});

it.each([
  [{ code: "PREPARATION_CANCELLED" }, null],
  [
    "This selection has expired. Open the area selector again.",
    "This selection has expired. Open the area selector again.",
  ],
])(
  "uses the typed start result even if Home missed the cancelled event",
  async (reason, expected) => {
    const { controller, invoke, started, finish } = await fixture(reason);
    try {
      finish(true);
      await started;
      expect(controller.current()).toMatchObject({ busy: "idle", running: false, error: expected });
      expect(invoke.mock.calls.some(([n]) => n === "fail_translation_preparation")).toBe(false);
    } finally {
      controller.dispose();
    }
  },
);

it("keeps a late warm failure quiet when Rust already accepted Cancel", async () => {
  const { controller, started, finish } = await fixture(undefined, false);
  try {
    finish(false);
    await started;
    expect(controller.current()).toMatchObject({ busy: "idle", running: false, error: null });
  } finally {
    controller.dispose();
  }
});

it("Home Stop during warming cannot restart capture when Core finishes", async () => {
  const { controller, invoke, started, finish } = await fixture();
  try {
    await controller.stop();
    expect(invoke).toHaveBeenCalledWith("stop_translation");
    expect(controller.current().busy).toBe("idle");
    finish(true);
    await started;
    expect(invoke.mock.calls.some(([n]) => n === "start_translation")).toBe(false);
  } finally {
    controller.dispose();
  }
});

it("preserves the original model error when delivering the failure is impossible", async () => {
  const { controller, started, finish } = await fixture(undefined, new Error("IPC unavailable"));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    finish(false);
    await started;
    expect(controller.current()).toMatchObject({
      busy: "idle",
      running: false,
      error: "Model unavailable",
    });
    expect(warn).toHaveBeenCalled();
  } finally {
    warn.mockRestore();
    controller.dispose();
  }
});

it("passes the find choice to both Rust calls", async () => {
  const { controller, invoke, started, finish, requestId } = await fixture(
    undefined,
    true,
    "ready",
    "find",
  );
  try {
    finish(true);
    await started;
    expect(invoke).toHaveBeenCalledWith(
      "prepare_translation",
      expect.objectContaining({ requestId, areas: "find" }),
    );
    expect(invoke).toHaveBeenCalledWith("start_translation", { requestId, areas: "find" });
  } finally {
    controller.dispose();
  }
});
