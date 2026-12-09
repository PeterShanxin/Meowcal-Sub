import {
  limits,
  publicCopy,
  screenshotAlt,
  validateName,
  sendDraft,
  type DraftFile,
} from "./feedback-files";
import { checkedDescription } from "./feedback-issue-length";
import { parseBody } from "./feedback-markdown";
import type { RestoredDraft } from "./feedback-draft-storage";
import type { FeedbackPreview, FeedbackType } from "./feedback-model";

export class FeedbackDraft {
  type: FeedbackType | "";
  title = "";
  body = "";
  basic = false;
  files: DraftFile[] = [];
  selected = new Set<string>();
  requestId = crypto.randomUUID();
  private nextId = 0;
  private screenshots = 0;
  private disposed = false;
  private parsedBody = parseBody("");
  private parsedText = "";

  constructor(readonly faultCode: string | null) {
    this.type = faultCode?.startsWith("OCR_") ? "ocr" : faultCode !== null ? "error" : "";
  }

  restore(saved: RestoredDraft) {
    const entryType = this.type;
    Object.assign(this, saved);
    // An explicit error entry sets the category without losing the draft's
    // contents or changing the identity of any previous confirmed attempt.
    if (this.faultCode !== null && this.type !== entryType) {
      this.type = entryType;
      this.requestId = crypto.randomUUID();
    }
    this.nextId = Math.max(-1, ...saved.files.map((file) => file.id)) + 1;
    this.screenshots = this.nextId;
    for (const file of this.files) {
      if (file.publicFile?.type.startsWith("image/"))
        file.url = URL.createObjectURL(file.publicFile);
    }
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
  get publicCounts() {
    const active = this.files.filter(
      (f) => !f.encrypted && (!f.inline || this.parsed.referenced.has(f.id)),
    );
    const images = active.filter(
      (f) => f.publicFile?.type.startsWith("image/") && this.parsed.embedded.has(f.id),
    ).length;
    return { images, files: active.length - images };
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
    if (this.disposed) return start;
    const entry: DraftFile = {
      id,
      original: copy ?? file,
      publicFile: copy,
      inline,
      encrypted: !inline,
    };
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
  check(preview: FeedbackPreview) {
    const plan = limits(this.files, this.parsed.referenced, this.selected.size);
    return {
      ...plan,
      description: checkedDescription(this, plan.publicFiles, preview),
    };
  }
  send(preview: FeedbackPreview) {
    const { publicFiles, privateFiles, description } = this.check(preview);
    return sendDraft(
      {
        requestId: this.requestId,
        snapshotId: preview.snapshotId,
        type: this.type,
        publicReport: { title: this.title.trim(), basic: this.basic },
        materialIds: [...this.selected],
      },
      description,
      publicFiles,
      privateFiles,
    );
  }
}
