import { afterEach, expect, it, vi } from "vitest";
import { setupDisplayNotice } from "../../src/scripts/display-notice";

afterEach(() => vi.unstubAllGlobals());

async function shownNotice() {
  const keys = new EventTarget();
  const listeners = new Map<string, () => void>();
  const invoke = vi.fn(async (_command: string, { visible }: { visible: boolean }) =>
    visible ? { deviceId: "one", bounds: { x: 0, y: 0 }, scaleFactor: 1 } : null,
  );
  const notice = { hidden: true, querySelector: () => ({ disabled: false }) };
  vi.stubGlobal("document", {
    querySelector: () => notice,
    body: { classList: { add: vi.fn(), remove: vi.fn() } },
  });
  vi.stubGlobal("window", {
    TauriBridge: {
      invoke,
      event: {
        emit: vi.fn(),
        listen: async (name: string, listener: () => void) => listeners.set(name, listener),
      },
    },
    addEventListener: keys.addEventListener.bind(keys),
    setTimeout,
    clearTimeout,
  });
  const watch = vi.fn();
  const control = await setupDisplayNotice(watch, vi.fn(), vi.fn());
  control.visibility(7);
  listeners.get("display-invalidated")!();
  await vi.waitFor(() => expect(watch).toHaveBeenCalledWith(expect.any(Function)));
  return {
    notice,
    press: (type: string, key: string) =>
      keys.dispatchEvent(Object.assign(new Event(type), { key })),
    hides: () => invoke.mock.calls.filter(([, { visible }]) => !visible).length,
  };
}

// A hidden overlay hands the keyboard to the player, which leaves full screen
// when it sees Escape released.
it("stays until Escape is released, so the player does not receive the key", async () => {
  const { notice, press, hides } = await shownNotice();
  press("keydown", "Escape");
  expect(notice.hidden).toBe(false);
  expect(hides()).toBe(0);
  press("keyup", "Tab");
  expect(hides()).toBe(0);
  press("keyup", "Escape");
  expect(notice.hidden).toBe(true);
  expect(hides()).toBe(1);
});
