import type { AppController } from "./app-controller";
import { profiles } from "./recognition";
import type { SettingsActions } from "./settings-view";
import type { SettingsSection } from "./settings-sections";
import { APPEARANCE_EVENT, type AppearancePreferences } from "./theme";

/** What the Settings screen needs from the shell beyond the controller. */
export interface SettingsHost {
  setSection(section: SettingsSection): void;
  showFeedback(): void;
  openRepair(): void;
  showTour(event: Event): void;
}

/** Saves the appearance and tells the other windows. */
export function saveAppearance(controller: AppController, appearance: AppearancePreferences): void {
  void controller.updatePreference("appearance", appearance);
  void window.TauriBridge.event.emit(APPEARANCE_EVENT, appearance);
}

export function settingsActions(controller: AppController, host: SettingsHost): SettingsActions {
  return {
    onUiLanguage: (value) => void controller.setUiLanguage(value),
    onSection: (section) => host.setSection(section),
    onFeedback: () => host.showFeedback(),
    onLogLevel: (level) => void controller.setLogLevel(level),
    onTranslationShortcuts: (config) => void controller.shortcuts.save(config),
    onRecognition: (value) => void controller.setRecognitionPreset(value),
    onGpuDetection: (gpuDetection) => void controller.setRecognition({ gpuDetection }),
    onOcrEngine: (engine) => void controller.setRecognition({ engine }),
    onProfile: (profile) => void controller.setRecognition(profiles[profile]),
    onNames: (patch) => void controller.setNames(patch),
    onTranslateAllOcrText: (enabled) => void controller.setTranslateAllOcrText(enabled),
    onFindSubtitles: (enabled) => void controller.updatePreference("findSubtitles", enabled),
    onAutoAreaLimit: (limit) => void controller.updatePreference("autoAreaLimit", limit),
    onSuggestNewPlace: (enabled) => void controller.updatePreference("suggestNewPlace", enabled),
    onShowTour: (event) => host.showTour(event),
    onAutomatic: (action) => void controller.automatic.run(action),
    onRepair: () => host.openRepair(),
    onTest: () => void controller.testTranslation(),
    onDeveloper: (enabled) => controller.setDeveloperMode(enabled),
    onShowInScreenCapture: (enabled) => void controller.setShowInScreenCapture(enabled),
    onDiagnostics: (showDiagnostics) => void controller.updateOverlay({ showDiagnostics }),
    onCheckUpdates: () => void controller.checkForUpdates(),
    onInstallUpdate: () => void controller.installUpdate(),
    onCpuOnly: (enabled) => void controller.setRecognition({ cpuOnly: enabled }),
    onAppearance: (appearance) => saveAppearance(controller, appearance),
    onAutoCheckUpdates: (enabled) => void controller.updatePreference("autoCheckUpdates", enabled),
  };
}
