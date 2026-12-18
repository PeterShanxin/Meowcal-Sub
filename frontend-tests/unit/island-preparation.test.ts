import { afterEach, expect, it, vi } from "vitest";
import { AppController } from "../../src/ui/app-controller";
import type { StartAreas } from "../../src/ui/contracts";

async function fixture(
  startError?: unknown,
  reportFailure: boolean | Error = true,
  areas: StartAreas = "last",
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
      return { phase: "ready" };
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
        return () => listeners.delete(name);
      },
    },
  };
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  vi.stubGlobal("window", { TauriBridge: bridge, setTimeout, clearTimeout });
  const controller = new AppController(() => {});
  await controller.initialize();
  bridge.isBrowserMode.mockReturnValue(false);
  const started = controller.start(areas);
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("refresh_engine_status"));
  const requestId = invoke.mock.calls.find(([name]) => name === "prepare_translation")?.[1]
    ?.requestId;
  return { controller, invoke, emit, started, finish, requestId };
}
afterEach(() => vi.unstubAllGlobals());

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
  const { controller, invoke, started, finish, requestId } = await fixture(undefined, true, "find");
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
