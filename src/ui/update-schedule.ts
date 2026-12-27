import type { AppController } from "./app-controller";
import type { ListenerGroup } from "./listener-group";

export async function scheduleUpdateChecks(
  listeners: ListenerGroup,
  check: () => Promise<number | null>,
) {
  const timer = window.setTimeout(check, 2000);
  listeners.add(() => window.clearTimeout(timer));
  await window.TauriBridge.event
    .listen("update-check-tick", check)
    .then((stop) => listeners.add(stop))
    .catch(() => console.warn("[Meowcal] update reminders unavailable"));
}

export function recordCheckTime(app: AppController, completedAtMs: number) {
  const { settings, settingsRead } = app.current();
  app.publish({ settings: { ...settings, lastUpdateCheckTimeMs: completedAtMs } });
  if (settingsRead === "ready") {
    void window.TauriBridge.invoke("record_automatic_update_check", { completedAtMs }).catch(
      () => {},
    );
  }
}
