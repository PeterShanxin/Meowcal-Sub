import { t } from "../i18n";
import type { UiSnapshot } from "./contracts";
import { describeError, type MessagePresentation } from "./error-copy";
import { startFailure } from "./repair-next-step";
import { unsavedMessage } from "./unsaved-settings";
import { currentBackend } from "./automatic-settings-view";
import { noticeText } from "./setup-progress";

export function toastMessage(snapshot: UiSnapshot): MessagePresentation | null {
  const { error, settingsSave, automaticFailure, notice } = snapshot;
  if (error)
    return snapshot.startFailure?.message === error
      ? startFailure(error, snapshot.storeManaged)
      : describeError(error);
  if (settingsSave.kind === "error")
    return { text: unsavedMessage(settingsSave.names, settingsSave.inUse), action: null };
  if (automaticFailure && snapshot.busy === "idle") {
    const step = {
      download: t("Acceleration download failed."),
      calibrate: t("Calibration failed."),
      installed: t("Acceleration installed. Calibration failed."),
      incomplete: t("Acceleration download or calibration failed."),
      sample: t("Calibration complete. The sample translation failed."),
    }[automaticFailure];
    const backend = currentBackend(snapshot);
    const state = backend
      ? t("Using {backend}", { backend })
      : snapshot.running
        ? t("Translation is running.")
        : snapshot.engine?.phase?.toLowerCase() === "notrunning"
          ? t("The translation engine is stopped.")
          : "";
    return {
      text: state ? t("{step} {state}", { step, state }) : step,
      action: { kind: "repair", label: "Check & Repair" },
    };
  }
  return notice ? { text: noticeText(snapshot), action: null } : null;
}
