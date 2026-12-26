import type { LitElement } from "lit";
import type { AppController } from "./app-controller";
import type { MessageAction } from "./error-copy";
import { openAppFiles } from "./app-files";
import { startFailure } from "./repair-next-step";
import { foldFailedStart } from "./translation-preparation";

export function openWindowsSettings(controller: Pick<AppController, "publish">) {
  return openAppFiles("windowsSettings").catch(() =>
    controller.publish({ error: "Could not open the link." }),
  );
}

export async function runMessageAction(
  host: LitElement,
  controller: AppController,
  repair: () => void,
  action?: MessageAction,
) {
  const snapshot = controller.current();
  const failure = snapshot.startFailure;
  if (failure && (!action || snapshot.error === failure.message)) {
    if (snapshot.busy !== "idle" || snapshot.running) return;
    action = startFailure(failure.message, snapshot.storeManaged).action.kind;
    await foldFailedStart(failure.requestId);
    if (controller.current().startFailure !== failure) return;
    controller.setScreen("home");
    if (action === "windowsSettings") return openWindowsSettings(controller);
    if (action === "retryStart") return controller.start(failure.areas, failure.monitor);
    if (action === "selectRegion") return controller.start("drawn");
    if (
      action === "chooseLanguage" ||
      ((action === "reinstallReader" || action === "installLanguage") &&
        failure.source !== snapshot.settings.sourceLanguage)
    ) {
      await host.updateComplete;
      host.querySelector<HTMLButtonElement>(".language-source")?.click();
      return;
    }
  } else if (action) controller.dismissMessage();
  else return;
  if (action === "selectRegion") return controller.selectRegion();
  if (snapshot.running) await controller.stop();
  if (controller.current().running) return;
  if (action === "reinstallReader" || action === "installLanguage")
    return controller.installOcr(action === "reinstallReader");
  repair();
}
