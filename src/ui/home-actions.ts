import type { LitElement } from "lit";
import type { AppController } from "./app-controller";
import type { HomePresentation } from "./contracts";
import { locateEngineFolder, repairEngineFolder } from "./engine-status-controller";
import type { FeatureTour } from "./feature-tour";
import { tourSeen } from "./feature-tour-state";
import { FIND_SETTING_SELECTOR } from "./find-subtitles-settings";
import type { HomeActions } from "./home-parts";
import { pickLanguage } from "./home-view";
import { dismissalKey } from "./recognition";
import { saveAppearance } from "./settings-actions";
import type { SettingsSection } from "./settings-sections";
import { THEME_SETTING_SELECTOR } from "./theme-settings-view";

/** What Home needs from the shell beyond the controller. */
export interface HomeHost {
  app: LitElement;
  tour(): FeatureTour | null;
  setSection(section: SettingsSection): void;
  showFeedback(): void;
  openRepair(): void;
}

/** Takes the user to one control in Settings. */
export async function openSetting(
  { app, setSection }: Pick<HomeHost, "app" | "setSection">,
  controller: AppController,
  section: SettingsSection,
  selector: string,
  block: "center" | "start",
): Promise<void> {
  setSection(section);
  controller.setScreen("settings");
  await app.updateComplete;
  const control = app.querySelector<HTMLElement>(selector);
  control?.scrollIntoView({ block });
  control?.focus();
}

export const openThemes = (host: Pick<HomeHost, "app" | "setSection">, controller: AppController) =>
  void openSetting(host, controller, "general", THEME_SETTING_SELECTOR, "start");

export function homeActions(
  controller: AppController,
  presentation: HomePresentation,
  host: HomeHost,
): HomeActions {
  const { app } = host;

  const openFindSetting = () =>
    void openSetting(host, controller, "translation", FIND_SETTING_SELECTOR, "center");

  function runPrimary() {
    switch (presentation.action) {
      case "repair":
        return host.openRepair();
      case "setup":
        return controller.openSetup();
      case "repairFolder":
        return repairEngineFolder(controller);
      case "installOcr":
        return controller.installOcr();
      case "selectRegion":
        return controller.selectRegion();
      case "start":
        return controller.start(controller.current().settings.findSubtitles ? "find" : "drawn");
      case "stop":
        return controller.stop();
    }
  }

  return {
    onSwap: () => void controller.setLanguage("swap"),
    onLanguage: (side, value) => void pickLanguage(app, controller, side, value),
    onPrimary: () => void runPrimary(),
    onLocate: () => void locateEngineFolder(controller),
    onInstallReader: () => void controller.installOcr(true),
    onDismissReader: () => {
      localStorage.setItem(dismissalKey(controller.current().settings.sourceLanguage), "1");
      app.requestUpdate();
    },
    onHintAcknowledged: () => app.requestUpdate(),
    onError: (error) => controller.publish({ error }),
    onStartSaved: () => void controller.start("last"),
    // The first press explains finding and offers it; later ones open its setting.
    onChooseFinding: (event) => {
      if (controller.current().settings.findSubtitles || tourSeen("find")) openFindSetting();
      else void host.tour()?.open("find", event.currentTarget as Element, openFindSetting);
    },
    onFinding: (automatic, origin) => {
      const apply = () => void controller.updatePreference("findSubtitles", automatic);
      // The first time, the tour explains finding. Its end asks again; Skip keeps the pick.
      if (automatic && !tourSeen("find")) void host.tour()?.open("find", origin, apply);
      else apply();
    },
    onReport: () => host.showFeedback(),
    onStopAndRepair: () =>
      void (async () => {
        if (controller.current().running) await controller.stop();
        if (!controller.current().running) host.openRepair();
      })(),
    onThemeNotice: (notice) => {
      saveAppearance(controller, { ...controller.current().settings.appearance, notice });
      if (notice === "explored") openThemes(host, controller);
    },
  };
}
