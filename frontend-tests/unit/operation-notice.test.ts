import { afterEach, expect, it, vi } from "vitest";
import { AppController } from "../../src/ui/app-controller";
import { operationReason } from "../../src/ui/home-state";

afterEach(() => vi.unstubAllGlobals());

function setup() {
  let finish!: () => void;
  const download = new Promise<void>((resolve) => (finish = resolve));
  const invoke = vi.fn((command: string) =>
    command === "install_source_pack" ? download : Promise.resolve(undefined),
  );
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: () => {} });
  vi.stubGlobal("window", {
    TauriBridge: { invoke, isBrowserMode: () => true },
    setTimeout,
    clearTimeout,
  });
  const controller = new AppController(() => {});
  controller.publish({ busy: "idle", settingsRead: "ready" });
  return { controller, finish };
}

it("keeps explaining a running download after a new page or language", async () => {
  const { controller, finish } = setup();
  const install = controller.installOcr(true);
  const reason = operationReason(controller.current());
  expect(reason).toBe("Downloading subtitle reader…");

  controller.setScreen("settings");
  expect(operationReason(controller.current())).toBe(reason);
  controller.setScreen("home");
  await controller.setLanguage("target", "fr");
  expect(operationReason(controller.current())).toBe(reason);

  finish();
  await install;
  expect(controller.current().busy).toBe("idle");
  controller.dispose();
});

it("leaves a finished result behind on the next page", () => {
  const { controller } = setup();
  controller.publish({ notice: "Translation stopped" });
  controller.setScreen("settings");
  expect(controller.current().notice).toBeNull();
  controller.dispose();
});
