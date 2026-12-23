import type { ReactiveController, ReactiveControllerHost } from "lit";
import { FeedbackDraft } from "./feedback-draft";
import { DraftStore } from "./feedback-draft-store";

const saveDelay = 400;

/** Owns the draft of the open form and its copy on this computer. */
export class DraftKeeper implements ReactiveController {
  draft = new FeedbackDraft(null);
  /** The saved draft is still being read, so the form must wait. */
  opening = false;
  restored = false;
  /** Diagnostics that were selected before. They are never saved. */
  diagnostics = false;
  missing: string[] = [];
  failed: "load" | "read" | "save" | "discard" | "" = "";
  private store: DraftStore | null = null;
  private saved = false;
  private running: Promise<void> = Promise.resolve();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private host: ReactiveControllerHost) {
    host.addController(this);
  }
  hostConnected() {}

  /** Start the form with the draft that was left, if there is one. */
  async open(code: string | null) {
    this.close();
    const draft = (this.draft = new FeedbackDraft(code));
    const store = (this.store = new DraftStore(code === null ? "general" : "error"));
    this.opening = true;
    this.host.requestUpdate();
    try {
      const saved = await store.load();
      if (store !== this.store) return;
      if (saved) {
        const missing = await draft.restore(saved);
        if (store !== this.store) return;
        this.saved = true;
        this.restored = !!(saved.fields.title || saved.fields.body || saved.files.length);
        this.diagnostics = saved.fields.diagnostics;
        this.missing = missing;
      }
    } catch (error) {
      if (store !== this.store) return;
      this.failed = String(error) === "FEEDBACK_DRAFT_UNAVAILABLE" ? "read" : "load";
    }
    this.opening = false;
    this.host.requestUpdate();
  }

  /** A saved draft is there but cannot be read now. Writing would replace it. */
  get blocked() {
    return this.failed === "read";
  }

  /** Save soon, also while the reporter keeps typing. */
  edited() {
    this.timer ??= setTimeout(() => void this.save(), saveDelay);
  }

  /** Save now. A failure is shown in the form and never stops it. */
  async save() {
    clearTimeout(this.timer);
    this.timer = undefined;
    const { store, draft } = this;
    if (!store || this.opening || this.blocked) return;
    if (!draft.empty) {
      this.saved = true;
      const snapshot = draft.snapshot();
      await this.attempt("save", () => store.save(snapshot));
    } else if (this.saved) await this.remove(store);
  }

  /** Save what is still waiting or could not be saved before. */
  async flush() {
    if (this.timer !== undefined) await this.save();
    await this.running.catch(() => {});
    if (this.failed === "save") await this.save();
  }

  /** Delete the draft here and on this computer, and start over. */
  async discard(code: string | null) {
    const { store } = this;
    if (!store) return;
    this.forget();
    this.draft = new FeedbackDraft(code);
    this.host.requestUpdate();
    await this.remove(store);
  }

  /** The draft is posted, so only the open form still shows it. */
  async posted() {
    const { store, draft } = this;
    this.store = null;
    this.forget(false);
    if (!store) return;
    const reports = draft.unsettled.map((r) => r.record);
    if (!reports.length) return this.remove(store);
    // Earlier versions with an unknown outcome stay on record.
    const snapshot = { ...new FeedbackDraft(null).snapshot(), reports };
    await this.attempt("save", () => store.save(snapshot));
  }

  close() {
    this.store = null;
    this.saved = this.opening = false;
    this.forget();
    this.draft = new FeedbackDraft(null);
  }

  private forget(dispose = true) {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (dispose) this.draft.dispose();
    this.restored = this.diagnostics = false;
    this.missing = [];
    this.failed = "";
  }

  private remove(store: DraftStore) {
    this.saved = false;
    return this.attempt("discard", () => store.discard());
  }

  private async attempt(operation: "save" | "discard", action: () => Promise<void>) {
    const { draft } = this;
    let failed: DraftKeeper["failed"] = "";
    try {
      this.running = action();
      await this.running;
    } catch {
      failed = operation;
      if (operation === "discard") this.saved = true;
    }
    if (draft !== this.draft || (failed === this.failed && !failed)) return;
    this.failed = failed;
    this.host.requestUpdate();
  }
}
