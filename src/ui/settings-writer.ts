import type { AppSettings, UiSnapshot } from "./contracts";
import { confirmUiLanguage, type UiLanguage } from "../i18n";

export type SettingsSaveState = { kind: "idle" | "saving" } | { kind: "error"; message: string };
type Pending<T> = { value: T; saved: boolean; error?: string };

/** Order explicit settings and language edits without turning a locale edit into a full save. */
export class SettingsWriter {
  private tail: Promise<void> = Promise.resolve();
  private revision = 0;
  private deferredSettings = false;
  private settings?: Pending<AppSettings>;
  private editedPair?: Pick<AppSettings, "sourceLanguage" | "targetLanguage">;
  private language?: Pending<UiLanguage>;

  constructor(private readonly publish: (state: SettingsSaveState) => void) {}

  listenCaptureVisibility(app: {
    current(): UiSnapshot;
    publish(patch: Partial<UiSnapshot>): void;
  }): Promise<() => void> {
    return window.TauriBridge.event.listen("overlay-screen-capture-changed", ({ payload }) => {
      if (typeof payload !== "boolean") return;
      if (this.settings && !this.settings.saved)
        this.settings.value.overlay.showInScreenCapture = payload;
      const { settings } = app.current();
      app.publish({
        settings: { ...settings, overlay: { ...settings.overlay, showInScreenCapture: payload } },
      });
    });
  }

  markPending(): void {
    this.deferredSettings = true;
    ++this.revision;
    this.publish({ kind: "saving" });
  }

  save(settings: AppSettings, preserveLanguages = true): Promise<void> {
    this.deferredSettings = false;
    if (!preserveLanguages) {
      const { sourceLanguage, targetLanguage } = settings;
      this.editedPair = { sourceLanguage, targetLanguage };
    }
    this.settings = { value: structuredClone(settings), saved: false };
    return this.enqueue(this.settings);
  }

  discardPairEdit = (): void => {
    this.editedPair = undefined;
  };

  saveLanguage(language: UiLanguage): Promise<void> {
    this.language = { value: language, saved: false };
    return this.enqueue(undefined, this.language);
  }

  retry(): Promise<void> {
    return this.enqueue(this.settings, this.language);
  }

  private enqueue(settings?: Pending<AppSettings>, language?: Pending<UiLanguage>): Promise<void> {
    const revision = ++this.revision;
    this.publish({ kind: "saving" });
    const write = this.tail.then(async () => {
      let active: Pending<unknown> | undefined;
      try {
        if (settings && !settings.saved) {
          active = settings;
          const edit = this.editedPair;
          const editsPair =
            edit?.sourceLanguage === settings.value.sourceLanguage &&
            edit.targetLanguage === settings.value.targetLanguage;
          await window.TauriBridge.invoke("save_settings", {
            settings: settings.value,
            preserveLanguages: !editsPair,
          });
          if (editsPair && edit === this.editedPair) this.editedPair = undefined;
          settings.saved = true;
        }
        if (language && !language.saved) {
          active = language;
          await window.TauriBridge.invoke("set_ui_language", { language: language.value });
          language.saved = true;
          if (language === this.language) confirmUiLanguage(language.value);
        }
      } catch (error) {
        if (active) active.error = error instanceof Error ? error.message : String(error);
        throw error;
      } finally {
        if (revision === this.revision) this.publishPendingState();
      }
    });
    this.tail = write.catch(() => {});
    return write;
  }

  private publishPendingState(): void {
    const pending = [this.settings, this.language].filter((edit) => edit && !edit.saved);
    const failed = pending.find((edit) => edit?.error !== undefined);
    if (failed?.error !== undefined) this.publish({ kind: "error", message: failed.error });
    else this.publish({ kind: this.deferredSettings || pending.length ? "saving" : "idle" });
  }
}
