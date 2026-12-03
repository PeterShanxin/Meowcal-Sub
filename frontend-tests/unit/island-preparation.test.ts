import { afterEach, expect, it, vi } from "vitest";
import { AppController } from "../../src/ui/app-controller";

async function fixture() {
  const listeners = new Map<string, (event: { payload: unknown }) => void>();
  let finish!: (success: boolean) => void;
  const warming = new Promise<boolean>((resolve) => (finish = resolve));
  const emit = vi.fn(async (name: string, payload: unknown) => {
    listeners.get(name)?.({ payload });
    if (name === "overlay-preparation-failed")
      listeners.get("overlay-start-decision")?.({
        payload: { ...(payload as object), decision: "failed" },
      });
  });
  const invoke = vi.fn(async (name: string) => {
    if (name === "get_settings") return {};
    if (name === "get_capture_region") return { x: 1, y: 100, width: 100, height: 50 };
    if (name === "get_engine_status") return { phase: "ready" };
    if (name === "refresh_engine_status") {
      if (!(await warming)) throw new Error("Model unavailable");
      return { phase: "ready" };
    }
  });
  const bridge = {
    isBrowserMode: vi.fn(() => true),
    invoke,
    event: {
      emit,
      listen: async (name: string, cb: (event: { payload: unknown }) => void) => {
        listeners.set(name, cb);
        return () => listeners.delete(name);
      },
    },
  };
  vi.stubGlobal("localStorage", { getItem: () => null });
  vi.stubGlobal("window", { TauriBridge: bridge, setTimeout, clearTimeout });
  const controller = new AppController(() => {});
  await controller.initialize();
  bridge.isBrowserMode.mockReturnValue(false);
  const started = controller.start(true);
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("refresh_engine_status"));
  return { controller, invoke, emit, started, finish };
}
afterEach(() => vi.unstubAllGlobals());

it.each(["ready", "failed", "cancelled"] as const)(
  "shows the overlay while warming and handles %s",
  async (outcome) => {
    const { controller, invoke, emit, started, finish } = await fixture();
    try {
      expect(invoke).toHaveBeenCalledWith(
        "prepare_translation",
        expect.objectContaining({ requestId: expect.any(String) }),
      );
      expect(controller.current().busy).toBe("warming");
      const [, args] = invoke.mock.calls.find(
        ([name]) => name === "prepare_translation",
      )! as unknown as [string, { requestId: string }];
      const { requestId } = args;
      if (outcome === "cancelled")
        await emit("overlay-start-decision", { requestId, decision: "cancel" });
      finish(outcome !== "failed");
      if (outcome === "ready") {
        await vi.waitFor(() =>
          expect(emit).toHaveBeenCalledWith("overlay-model-ready", { requestId }),
        );
        expect(invoke).not.toHaveBeenCalledWith("start_translation", expect.anything());
        await emit("overlay-start-decision", { requestId, decision: "start" });
      }
      await started;
      if (outcome === "failed")
        expect(emit).toHaveBeenCalledWith("overlay-preparation-failed", {
          requestId,
          message: "Model unavailable",
        });
      expect(invoke.mock.calls.filter(([name]) => name === "start_translation")).toHaveLength(
        outcome === "ready" ? 1 : 0,
      );
      expect(controller.current()).toMatchObject({ busy: "idle", running: outcome === "ready" });
    } finally {
      finish(true);
      controller.dispose();
    }
  },
);

it("sends a warming failure to the overlay even when Home is not visible", async () => {
  const { controller, emit, started, finish } = await fixture();
  try {
    finish(false);
    await started;
    expect(emit).toHaveBeenCalledWith("overlay-preparation-failed", {
      requestId: expect.any(String),
      message: "Model unavailable",
    });
  } finally {
    controller.dispose();
  }
});

it("honours Cancel after readiness resolves but before the island accepts", async () => {
  const { controller, invoke, emit, started, finish } = await fixture();
  try {
    finish(true);
    await vi.waitFor(() =>
      expect(emit).toHaveBeenCalledWith("overlay-model-ready", expect.anything()),
    );
    const [, payload] = emit.mock.calls.find(([name]) => name === "overlay-model-ready")!;
    const { requestId } = payload as { requestId: string };
    await emit("overlay-start-decision", { requestId: "expired", decision: "start" });
    await emit("overlay-start-decision", { requestId, decision: "cancel" });
    await emit("overlay-start-decision", { requestId, decision: "start" });
    await started;
    expect(invoke).toHaveBeenCalledWith("cancel_translation_preparation", { requestId });
    expect(invoke.mock.calls.filter(([name]) => name === "start_translation")).toHaveLength(0);
    expect(controller.current()).toMatchObject({ busy: "idle", running: false, error: null });
  } finally {
    controller.dispose();
  }
});
