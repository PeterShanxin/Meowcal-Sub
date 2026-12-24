import type { AppSettings, UiSnapshot } from "./contracts";
import { errorMessage } from "./error-copy";
import { samePair } from "./languages";
import { changedSettings, overlayNames } from "./unsaved-settings";
import { confirmUiLanguage, type UiLanguage } from "../i18n";

export type SettingsSaveState =
  | { kind: "idle" | "saving" }
  /** `names` are the settings that are not in the file. `inUse`: the app runs with them. */
  | { kind: "error"; message: string; names: string[]; inUse: boolean };
export type HomeOverlayPatch = Partial<
  Pick<
    AppSettings["overlay"],
    | "fontSize"
    | "textColor"
    | "plateOpacity"
    | "plateInitialPosition"
    | "lightBackground"
    | "showInScreenCapture"
    | "showDiagnostics"
  >
>;
type SettingsWrite = Pending<AppSettings> & { overlayRevision: number; edits: number };
type Pending<T> = { value: T; saved: boolean; error?: string };

/** `settings_service.rs` applied the settings, and only the file could not be written. */
const settingsInUse = (error: string) => error.startsWith("SETTINGS_NOT_SAVED:");

/** Order explicit settings and language edits without turning a locale edit into a full save. */
export class SettingsWriter {
  private tail: Promise<void> = Promise.resolve();
  private revision = 0;
  private deferredSettings = false;
  private settings?: SettingsWrite;
  private overlayEdits = new Map<string, number>();
  /** Each edited setting that is not in the file yet, with the number of its last edit. */
  private unsaved = new Map<string, number>();
  private edits = 0;
  private editedPair?: Pick<AppSettings, "sourceLanguage" | "targetLanguage">;
  private language?: Pending<UiLanguage>;

  constructor(private readonly publish: (state: SettingsSaveState) => void) {}

  listenCaptureVisibility(app: {
    current(): UiSnapshot;
    publish(patch: Partial<UiSnapshot>): void;
  }): Promise<() => void> {
    return window.TauriBridge.event.listen("overlay-screen-capture-changed", ({ payload }) => {
      if (typeof payload !== "boolean") return;
      this.overlayEdits.delete("showInScreenCapture");
      this.unsaved.delete(overlayNames.showInScreenCapture);
      if (this.settings && !this.settings.saved)
        this.settings.value.overlay.showInScreenCapture = payload;
      const { settings } = app.current();
      app.publish({
        settings: { ...settings, overlay: { ...settings.overlay, showInScreenCapture: payload } },
      });
    });
  }

  /** Note what an edit changes, so a failed save can name it. */
  noteEdit(before: AppSettings, after: AppSettings): void {
    this.noteNames(changedSettings(before, after));
  }

  noteNames(names: string[]): void {
    ++this.edits;
    for (const name of names) this.unsaved.set(name, this.edits);
  }

  markPending(patch: HomeOverlayPatch): void {
    this.noteNames((Object.keys(patch) as (keyof HomeOverlayPatch)[]).map((k) => overlayNames[k]));
    this.deferredSettings = true;
    ++this.revision;
    for (const field of Object.keys(patch)) this.overlayEdits.set(field, this.revision);
    this.publish({ kind: "saving" });
  }

  save(settings: AppSettings, preserveLanguages = true): Promise<void> {
    this.deferredSettings = false;
    if (!preserveLanguages) {
      const { sourceLanguage, targetLanguage } = settings;
      this.editedPair = { sourceLanguage, targetLanguage };
    }
    this.settings = {
      value: structuredClone(settings),
      saved: false,
      overlayRevision: this.revision,
      edits: this.edits,
    };
    return this.enqueue(this.settings);
  }

  discardPairEdit = (): void => {
    this.editedPair = undefined;
    this.unsaved.delete("Languages");
  };

  saveLanguage(language: UiLanguage): Promise<void> {
    this.language = { value: language, saved: false };
    return this.enqueue(undefined, this.language);
  }

  retry(): Promise<void> {
    return this.enqueue(this.settings, this.language);
  }

  private enqueue(settings?: SettingsWrite, language?: Pending<UiLanguage>): Promise<void> {
    const revision = ++this.revision;
    this.publish({ kind: "saving" });
    const write = this.tail.then(async () => {
      let active: Pending<unknown> | undefined;
      try {
        if (settings && !settings.saved) {
          active = settings;
          const edit = this.editedPair;
          const editsPair = edit && samePair(edit, settings.value);
          const edits = [...this.overlayEdits].filter(
            ([, revision]) => revision <= settings.overlayRevision,
          );
          await window.TauriBridge.invoke("save_settings", {
            ...(edits.length && {
              editedOverlayFields: edits.map(([field]) => field),
            }),
            settings: settings.value,
            preserveLanguages: !editsPair,
          });
          for (const [field, revision] of edits)
            if (this.overlayEdits.get(field) === revision) this.overlayEdits.delete(field);
          if (editsPair && edit === this.editedPair) this.editedPair = undefined;
          for (const [name, edit] of this.unsaved)
            if (edit <= settings.edits) this.unsaved.delete(name);
          settings.saved = true;
        }
        if (language && !language.saved) {
          active = language;
          await window.TauriBridge.invoke("set_ui_language", { language: language.value });
          language.saved = true;
          if (language === this.language) confirmUiLanguage(language.value);
        }
      } catch (error) {
        const message = errorMessage(error);
        if (active) active.error = message;
        // The change is in use, so whatever waited for this save can go on.
        if (!settingsInUse(message)) throw error;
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
    if (failed?.error === undefined) {
      this.publish({ kind: this.deferredSettings || pending.length ? "saving" : "idle" });
      return;
    }
    const names = [...this.unsaved.keys()];
    if (pending.includes(this.language)) names.push("App language");
    const inUse = settingsInUse(failed.error);
    // A start saves the settings again. If the user changed none, nothing is lost.
    if (inUse && !names.length) this.publish({ kind: "idle" });
    else this.publish({ kind: "error", message: failed.error, names, inUse });
  }
}
