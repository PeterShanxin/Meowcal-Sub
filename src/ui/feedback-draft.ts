import {
  limits,
  publicCopy,
  screenshotAlt,
  validateName,
  freeze,
  packReport,
  type DraftFile,
} from "./feedback-files";
import { checkedDescription } from "./feedback-issue-length";
import { parseBody } from "./feedback-markdown";
import type { FeedbackPreview, FeedbackType } from "./feedback-model";
import type { Receipt } from "./feedback-delivery";
import { Attempts, type Attempt, type Report } from "./feedback-posting";

export class FeedbackDraft {
  type: FeedbackType | "";
  title = "";
  body = "";
  basic = true;
  files: DraftFile[] = [];
  selected = new Set<string>();
  private attempts = new Attempts();
  private nextId = 0;
  private screenshots = 0;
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
    this.withdraw();
    // Rust holds the diagnostics of a report until it cannot be sent any more.
    this.tell("feedback_release");
    for (const f of this.files) if (f.url) URL.revokeObjectURL(f.url);
    this.files = [];
  }
  /** Do not post this draft after a restart. */
  withdraw() {
    this.tell("feedback_withdraw");
  }
  private tell(command: string) {
    const { requestIds } = this.attempts;
    if (requestIds.length > 0) window.TauriBridge.invoke(command, { requestIds }).catch(() => {});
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
  /** The current content, frozen for sending. */
  report(preview: FeedbackPreview): Report {
    const { publicFiles, privateFiles, description } = this.check(preview);
    const identity = (f: DraftFile) => [f.digest, f.original.name];
    const attempt = this.attempts.of([
      this.type,
      this.title.trim(),
      description,
      this.basic,
      publicFiles.map(identity),
      privateFiles.map(identity),
      [...this.selected].sort(),
    ]);
    const request = {
      requestId: attempt.requestId,
      snapshotId: preview.snapshotId,
      type: this.type,
      publicReport: { title: this.title.trim(), basic: this.basic },
      materialIds: [...this.selected],
    };
    let packed: Promise<ArrayBuffer> | undefined;
    return {
      attempt,
      send: async () => {
        packed ??= packReport(request, description, publicFiles, privateFiles);
        return window.TauriBridge.invoke<Receipt>("feedback_send", await packed);
      },
    };
  }
  refuse(attempt: Attempt) {
    this.attempts.refuse(attempt);
  }
}
