import {
  limits,
  publicCopy,
  screenshotAlt,
  validateName,
  freeze,
  type DraftFile,
} from "./feedback-files";
import { checkedDescription } from "./feedback-issue-length";
import { parseBody } from "./feedback-markdown";
import type { FeedbackPreview, FeedbackType } from "./feedback-model";
import { Attempts } from "./feedback-posting";
import { removeImageReference } from "./feedback-references";
import { Report } from "./feedback-report";
import type { DraftSnapshot, RestoredDraft } from "./feedback-draft-store";

export class FeedbackDraft {
  type: FeedbackType | "";
  title = "";
  body = "";
  basic = true;
  files: DraftFile[] = [];
  selected = new Set<string>();
  /** The runtime record is selected until the reporter clears it. */
  private runtime = true;
  private nextId = 0;
  private screenshots = 0;
  private attempts = new Attempts<Report>();
  private restored: Report[] = [];
  private disposed = false;
  private parsedBody = parseBody("");
  private parsedText = "";

  constructor(faultCode: string | null) {
    this.type = faultCode?.startsWith("OCR_") ? "ocr" : faultCode !== null ? "error" : "";
  }

  get parsed() {
    if (this.parsedText !== this.body) {
      this.parsedBody = parseBody(this.body);
      this.parsedText = this.body;
    }
    return this.parsedBody;
  }
  get encrypted() {
    return this.selected.size + this.files.filter((f) => f.encrypted).length;
  }
  /** The files that a post includes, and those that the reporter can still toggle or remove. */
  get kept() {
    return this.files.filter((f) => !f.inline || this.parsed.referenced.has(f.id));
  }
  get empty() {
    return !(this.title.trim() || this.body.trim() || this.kept.length || this.unsettled.length);
  }
  /** The reports whose outcome is not known, oldest first. */
  get unsettled() {
    const reports = this.reports.filter((r) => r.unsettled);
    // The one on its way is the newest.
    return [...reports.filter((r) => !r.sending), ...reports.filter((r) => r.sending)];
  }
  private get reports() {
    return [...this.restored, ...this.attempts.all];
  }
  /** The report to tell the reporter about beside the draft. */
  get notable() {
    const { unsettled, reports } = this;
    return unsettled.filter((r) => r.unconfirmed).at(-1) ?? reports.filter((r) => r.receipt).at(-1);
  }
  dispose() {
    this.disposed = true;
    for (const f of this.files) if (f.url) URL.revokeObjectURL(f.url);
    this.files = [];
  }
  remove(f: DraftFile) {
    this.files = this.files.filter((other) => other !== f);
    if (f.url) URL.revokeObjectURL(f.url);
  }
  select(id: string, on: boolean) {
    const next = new Set(this.selected);
    if (on) next.add(id);
    else next.delete(id);
    if (id === "runtime") this.runtime = on;
    limits(this.files, this.parsed.referenced, next.size);
    this.selected = next;
  }
  async add(file: File, inline: boolean, start: number, end: number) {
    if (file.size > 16 * 1024 * 1024)
      throw Error(inline ? "FEEDBACK_PUBLIC_FILE_SIZE" : "FEEDBACK_TOO_LARGE");
    if (!inline) validateName(file.name);
    const id = this.nextId;
    const number = this.screenshots + 1;
    const copy = inline ? await publicCopy(file, number) : undefined;
    const frozen = await freeze(copy ?? file);
    const entry: DraftFile = {
      id,
      ...frozen,
      publicFile: copy,
      inline,
      encrypted: !inline,
    };
    if (this.disposed) return start;
    const token = inline ? `![${screenshotAlt(number)}](attachment:${id})` : "";
    const body = inline ? this.body.slice(0, start) + token + this.body.slice(end) : this.body;
    if ([...body].length > 10000) throw Error("FEEDBACK_BODY_LENGTH");
    const referenced = parseBody(body).referenced;
    // Once another file is added, release locally abandoned screenshots.
    const keep = this.files.filter((f) => !f.inline || referenced.has(f.id));
    limits([...keep, entry], referenced, this.selected.size);
    if (copy) entry.url = URL.createObjectURL(copy);
    for (const f of this.files) if (!keep.includes(f) && f.url) URL.revokeObjectURL(f.url);
    this.files = [...keep, entry];
    this.nextId++;
    if (inline) {
      this.body = body;
      this.screenshots = number;
    }
    return start + token.length;
  }
  async toggle(f: DraftFile) {
    const copy = f.encrypted ? await publicCopy(f.original) : undefined;
    if (this.disposed) return;
    const next: DraftFile = { ...f, encrypted: !f.encrypted, publicFile: copy, url: undefined };
    const files = this.files.map((other) => (other === f ? next : other));
    limits(files, this.parsed.referenced, this.selected.size);
    if (copy?.type.startsWith("image/")) next.url = URL.createObjectURL(copy);
    if (f.url) URL.revokeObjectURL(f.url);
    this.files = files;
  }
  private check(preview: FeedbackPreview) {
    const plan = limits(this.files, this.parsed.referenced, this.selected.size);
    return {
      ...plan,
      description: checkedDescription(this, plan.publicFiles, preview),
    };
  }
  /** Select the default diagnostics. */
  begin(preview: FeedbackPreview) {
    const runtime = preview.materials.filter((item) => item.kind === "runtime" && this.runtime);
    this.selected = new Set(runtime.map((item) => item.id));
  }
  private get diagnostics() {
    return [...this.selected].sort();
  }
  private content(preview: FeedbackPreview) {
    const { publicFiles, privateFiles, description } = this.check(preview);
    const identity = (f: DraftFile) => [f.digest, f.original.name];
    const { type, basic } = this;
    const title = this.title.trim();
    const files = [publicFiles.map(identity), privateFiles.map(identity)];
    return {
      draft: JSON.stringify([type, title, description, basic, ...files]),
      type,
      title,
      description,
      basic,
      publicFiles: publicFiles.map((f) => f.publicFile!),
      privateFiles: privateFiles.map((f) => f.original),
    };
  }
  /** Its diagnostics were not saved, so a report from before a restart matches by the rest. */
  private fromBefore(draft: string) {
    return this.restored.filter((r) => r.identity.draft === draft).at(-1);
  }
  /** The report of the current content, frozen for sending. */
  report(preview: FeedbackPreview): Report {
    const { draft, ...content } = this.content(preview);
    const restored = this.fromBefore(draft);
    if (restored) {
      restored.complete(content);
      return restored;
    }
    const { version, snapshotId } = preview;
    return this.attempts.of([draft, this.diagnostics], () => {
      const identity = {
        requestId: crypto.randomUUID(),
        draft,
        version,
        encrypted: this.encrypted,
      };
      return new Report(identity, content, { snapshotId, materialIds: [...this.selected] });
    });
  }
  /** Whether the draft still has the content of this report. */
  matches(report: Report, preview: FeedbackPreview) {
    try {
      const { draft } = this.content(preview);
      return (this.fromBefore(draft) ?? this.attempts.find([draft, this.diagnostics])) === report;
    } catch {
      return false;
    }
  }
  /** Whether the content as it is now is posted. */
  settled(preview: FeedbackPreview) {
    return this.reports.some((r) => r.receipt && this.matches(r, preview));
  }
  refuse(report: Report) {
    this.restored = this.restored.filter((r) => r !== report);
    this.attempts.refuse(report);
  }
  /** The draft as it is now, for saving. */
  snapshot(): DraftSnapshot {
    const { type, title, body, basic, runtime, nextId, screenshots } = this;
    const diagnostics = this.diagnostics.some((id) => id !== "runtime");
    return {
      fields: { type, title, body, basic, runtime, diagnostics, nextId, screenshots },
      files: this.kept,
      reports: [...this.reports.filter((r) => r.receipt), ...this.unsettled].map((r) => r.record),
    };
  }
  /** Take over a saved draft. Returns the names of files that could not be read. */
  async restore({ fields, files, reports }: RestoredDraft) {
    const missing: string[] = [];
    const restored: DraftFile[] = [];
    let { body } = fields;
    for (const { original, name, ...file } of files) {
      const { inline, encrypted } = file;
      try {
        if (!original) throw Error("FEEDBACK_FILE_READ");
        const publicFile = inline ? original : encrypted ? undefined : await publicCopy(original);
        restored.push({ ...file, original, publicFile });
      } catch {
        missing.push(name);
        for (let next = ""; inline && next !== body;) {
          next = body;
          body = removeImageReference(body, file.id, 0);
        }
      }
    }
    if (this.disposed) return missing;
    for (const f of restored)
      if (f.publicFile?.type.startsWith("image/")) f.url = URL.createObjectURL(f.publicFile);
    this.type = (fields.type as FeedbackType | "") || this.type;
    this.title = fields.title;
    this.body = body;
    this.basic = fields.basic;
    this.runtime = fields.runtime;
    this.nextId = fields.nextId;
    this.screenshots = fields.screenshots;
    // The same screenshot added again gets the same name, so the draft matches its report.
    while (missing.includes(`screenshot-${this.screenshots}.png`)) this.screenshots--;
    this.files = restored;
    this.restored = reports.map(({ identity, content, receipt }) => {
      const report = new Report(identity, content);
      report.unconfirmed = true;
      report.receipt = receipt;
      return report;
    });
    return missing;
  }
}
